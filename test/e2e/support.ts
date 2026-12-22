import { randomInt } from 'node:crypto';
import { AxeBuilder } from '@axe-core/playwright';
import {
  type APIRequestContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test';
import type {
  Board,
  ClockCommand,
  CreateTurnRequest,
  EventReceipt,
  IncomingEvent,
  MetricsResponse,
} from '../../src/contract.ts';

export { expect };

/** Día de la jornada de ejemplo. */
export const DAY = '2026-12-16';

/** Con esta letra del navegador, el texto queda al 200 %. */
const DOUBLE_FONT_PX = 32;

/** Un turno manejado por el API, como lo haría otro sistema o otra pantalla. */
export class Turn {
  readonly id: string;
  readonly #request: APIRequestContext;

  constructor(request: APIRequestContext, id: string) {
    this.#request = request;
    this.id = id;
  }

  async #call<T>(method: string, path: string, data?: unknown): Promise<T> {
    const response = await this.#request.fetch(`/api/turnos/${this.id}${path}`, {
      method,
      ...(data !== undefined && { data }),
    });
    const answer = await response.text();
    // Un evento rechazado responde 409 con su recibo; cualquier otra falla detiene la prueba.
    if (!response.ok() && !answer.includes('"resultado"')) {
      throw new Error(`${method} ${path}: ${response.status()} ${answer}`);
    }
    return JSON.parse(answer || 'null') as T;
  }

  board = () => this.#call<Board>('GET', '/tablero');
  metrics = () => this.#call<MetricsResponse>('GET', '/metricas');
  send = (event: IncomingEvent) => this.#call<EventReceipt>('POST', '/eventos', event);
  requestBox = (patientId: string) => this.#call('POST', `/pacientes/${patientId}/asignacion`);
  setBedSystemDown = (caido: boolean) => this.#call('PUT', '/simulador', { caido });
  remove = () => this.#call('DELETE', '');

  advance(time: string): Promise<Board> {
    const command: ClockCommand = { accion: 'avanzar', hasta: `${DAY}T${time}` };
    return this.#call('PUT', '/reloj', command);
  }

  /** Empieza la atención a la hora del turno: la persona sale de la cola. */
  async startCare(patientId: string, box = 'BOX-1'): Promise<void> {
    const { reloj } = await this.board();
    const receipt = await this.send({
      event_id: `EV-ATENCION-${patientId}`,
      paciente_id: patientId,
      tipo: 'inicio_atencion',
      fecha_hora: reloj.hora,
      box,
    });
    expect(receipt.resultado).toBe('aceptado');
  }

  /** Triage C2 de alguien sin llegada: queda «Por aclarar» con aviso de nivel 1. */
  async sendTriageWithoutArrival(patientId: string): Promise<void> {
    const { reloj } = await this.board();
    const receipt = await this.send({
      event_id: `EV-TRIAGE-${patientId}`,
      paciente_id: patientId,
      tipo: 'triage',
      fecha_hora: reloj.hora,
      categoria: 2,
    });
    expect(receipt.resultado).toBe('rechazado');
  }
}

/** Localizadores del tablero, por rol y nombre accesible. */
export class BoardPage {
  readonly page: Page;
  readonly header: Locator;
  readonly queue: Locator;
  readonly queueTitle: Locator;
  /** Tarjeta de quien sigue. */
  readonly next: Locator;
  /** A quién se le pasó el tiempo. */
  readonly exceeded: Locator;
  readonly band: Locator;
  readonly demo: Locator;
  readonly untriaged: Locator;
  readonly unresolved: Locator;
  readonly panel: Locator;
  readonly startTitle: Locator;

  constructor(page: Page) {
    this.page = page;
    this.header = page.getByRole('banner');
    this.queue = page.getByRole('table', { name: 'Cola' });
    this.queueTitle = page.getByRole('heading', { name: 'Cola', exact: true });
    this.next = page.getByRole('region', { name: /^Sigue/ });
    this.exceeded = page.getByRole('region', { name: /^Excedidos/ });
    this.band = page.getByRole('region', { name: 'Actuar ya' });
    this.demo = page.getByRole('region', { name: 'Demostración' });
    this.untriaged = page.getByRole('region', { name: /^Esperando triage/ });
    this.unresolved = page.getByRole('region', { name: /^Por aclarar/ });
    this.panel = page.getByRole('dialog');
    this.startTitle = page.getByRole('heading', { name: /^Quién sigue/ });
  }

  async open(turn: Turn): Promise<void> {
    await this.page.goto(`/#turno=${turn.id}`);
    await expect(this.queueTitle).toBeVisible();
  }

  row(patientId: string): Locator {
    return this.queue
      .getByRole('row')
      .filter({ has: this.page.getByRole('rowheader', { name: patientId }) });
  }

  /** Filas de personas, sin la de encabezados. */
  get rows(): Locator {
    return this.queue.getByRole('row').filter({ has: this.page.getByRole('rowheader') });
  }

  patients(): Promise<string[]> {
    return this.queue.getByRole('rowheader').allInnerTexts();
  }

  connectionNotice(scope: Page | Locator = this.page): Locator {
    return scope.getByRole('region', { name: 'Conexión' });
  }

  async expectTime(time: string): Promise<void> {
    await expect(this.header.getByRole('time')).toHaveText(`Hora del turno: ${time}`);
  }

  /** Abre una parte plegada de la página. */
  async unfold(title: string): Promise<void> {
    await this.page.getByText(title, { exact: true }).click();
  }

  async openPatient(patientId: string): Promise<void> {
    await this.row(patientId).getByRole('button', { name: patientId, exact: true }).click();
    await expect(this.panel.getByRole('heading', { name: 'Historial' })).toBeVisible();
  }

  async goOffline(): Promise<void> {
    await this.page.context().setOffline(true);
    await expect(this.connectionNotice().first()).toBeVisible();
  }

  async goOnline(): Promise<void> {
    await this.page.context().setOffline(false);
    await expect(this.connectionNotice()).toHaveCount(0);
  }
}

interface Fixtures {
  /** Abre turnos y los elimina al terminar, también los que se abren desde la página. */
  newTurn: (time?: string, request?: CreateTurnRequest) => Promise<Turn>;
  board: BoardPage;
}

const byte = () => randomInt(1, 255);

export const test = base.extend<Fixtures>({
  // Un origen por prueba: los topes por origen siguen activos y no se agotan entre pruebas.
  extraHTTPHeaders: async ({ extraHTTPHeaders }, use) => {
    await use({ ...extraHTTPHeaders, 'X-Forwarded-For': `10.${byte()}.${byte()}.${byte()}` });
  },
  newTurn: [
    async ({ request, context }, use) => {
      const opened: Array<Promise<Turn | null>> = [];
      context.on('response', (response) => {
        const { pathname } = new URL(response.url());
        if (pathname !== '/api/turnos' || response.status() !== 201) return;
        const read = async () =>
          new Turn(request, ((await response.json()) as Board).turno.turno_id);
        // Si la página se cerró antes de leer la respuesta, el turno vence solo.
        opened.push(read().catch(() => null));
      });
      await use(async (time, data = { datos: 'oficial' }) => {
        const response = await request.post('/api/turnos', { data });
        expect(response.status()).toBe(201);
        const turn = new Turn(request, ((await response.json()) as Board).turno.turno_id);
        opened.push(Promise.resolve(turn));
        if (time) await turn.advance(time);
        return turn;
      });
      // Una prueba puede haber eliminado el suyo.
      for (const turn of await Promise.all(opened)) await turn?.remove().catch(() => {});
    },
    { auto: true },
  ],
  // Ninguna prueba acepta errores de la página ni algo bloqueado por la política de contenido.
  board: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(error.message));
    page.on('console', (message) => {
      if (message.text().includes('Content Security Policy')) problems.push(message.text());
    });
    await use(new BoardPage(page));
    expect(problems).toEqual([]);
  },
});

/** Avanza con el teclado hasta que `target` tenga el foco. */
export async function tabTo(target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab'): Promise<void> {
  const page = target.page();
  for (let press = 0; press < 200; press += 1) {
    await page.keyboard.press(key);
    if (await target.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error(`Con ${key} no se llega a ${target}`);
}

/** Si al menos un punto del elemento está a la vista, sin nada encima. */
export function isUncovered(target: Locator): Promise<boolean> {
  return target.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const middle = (top + bottom) / 2;
    return [left + 4, (left + right) / 2, right - 4].some((x) => {
      const hit = document.elementFromPoint(x, middle);
      return hit !== null && element.contains(hit);
    });
  });
}

/**
 * Texto de lo que tiene el foco si algo lo tapa, o null si se ve. Mide en un solo paso: un tablero
 * nuevo puede quitar el elemento entre ubicarlo y medirlo.
 */
export function coveredFocus(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const focused = document.activeElement;
    if (!focused) return 'nada con foco';
    const { left, right, top, bottom } = focused.getBoundingClientRect();
    const seen = [left + 4, (left + right) / 2, right - 4].some((x) =>
      focused.contains(document.elementFromPoint(x, (top + bottom) / 2)),
    );
    return seen ? null : focused.outerHTML;
  });
}

export async function doubleText(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);
  await session.send('Page.setFontSizes', { fontSizes: { standard: DOUBLE_FONT_PX } });
}

/** Partes que obligarían a desplazarse hacia el lado: la página o el panel. */
export function sidewaysOverflow(page: Page, width: number): Promise<string[]> {
  return page.evaluate((limit) => {
    const parts = [document.documentElement, ...document.querySelectorAll('dialog')];
    return parts
      .filter((part) => part.scrollWidth > limit)
      .map((part) => `${part.tagName}: ${part.scrollWidth} px`);
  }, width);
}

/** Faltas de accesibilidad, con los elementos que las tienen. */
export async function axeViolations(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(', ')}`);
}
