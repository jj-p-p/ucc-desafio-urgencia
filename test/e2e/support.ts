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
  CategoryNumber,
  ClockCommand,
  CreateTurnRequest,
  EventReceipt,
  IncomingEvent,
  MetricsResponse,
} from '../../src/contract.ts';

export { expect, type Locator };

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
  put = <T>(path: string, data: unknown) => this.#call<T>('PUT', path, data);
  post = <T>(path: string, data: unknown) => this.#call<T>('POST', path, data);
  setBedSystemDown = (caido: boolean) => this.#call('PUT', '/simulador', { caido });
  remove = () => this.#call('DELETE', '');

  advance(time: string): Promise<Board> {
    const command: ClockCommand = { accion: 'avanzar', hasta: `${DAY}T${time}` };
    return this.#call('PUT', '/reloj', command);
  }

  /** Alguien que llega y se clasifica ahora. */
  async receive(patientId: string, category: CategoryNumber): Promise<void> {
    await this.post(`/pacientes/${patientId}/llegada`, {});
    const { esperando_triage } = await this.board();
    const visita = esperando_triage.find((row) => row.paciente_id === patientId)?.visita;
    await this.post(`/pacientes/${patientId}/triage`, { visita, categoria: category });
  }

  /** El primer box sin nadie dentro. */
  async emptyBox(): Promise<string> {
    const { en_atencion } = await this.board();
    const inUse = new Set(en_atencion.map(({ box }) => box));
    const box = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `BOX-${n}`).find((name) => !inUse.has(name));
    if (!box) throw new Error('No hay un box vacío');
    return box;
  }

  /** Pasa a la persona a un box, como desde otra pantalla. */
  async move(patientId: string, box: string): Promise<void> {
    const { cola } = await this.board();
    const visita = cola.find((row) => row.paciente_id === patientId)?.visita;
    await this.post(`/pacientes/${patientId}/atencion`, { visita, box });
  }

  /** Pide box y espera a que el sistema de camas asigne uno. */
  async assign(patientId: string): Promise<string> {
    await this.requestBox(patientId);
    let box: string | null = null;
    await expect
      .poll(
        async () => {
          const { cola } = await this.board();
          box = cola.find((row) => row.paciente_id === patientId)?.asignacion?.box ?? null;
          return box;
        },
        { timeout: 25_000 },
      )
      .not.toBeNull();
    return box ?? '';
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

  /** Triage C2 de alguien sin llegada: queda «Por aclarar». */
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

/** Las demoras del sistema de camas son al azar: una solicitud puede tomar varias rondas. */
export const BOX_TIMEOUT = 25_000;

/** Más de lo que la pantalla espera para decir que no sabe. */
const STALE_MS = 21_000;

export type ViewName = 'Cola' | 'Triage' | 'En atención' | 'Historial';

/** Localizadores del tablero, por rol y nombre accesible. */
export class BoardPage {
  readonly page: Page;
  readonly header: Locator;
  /** Lo que no puede esperar, en el encabezado de todas las vistas. */
  readonly urgent: Locator;
  readonly queue: Locator;
  /** Título de la vista abierta, que recibe el foco al cambiar. */
  readonly title: Locator;
  readonly ended: Locator;
  readonly untriaged: Locator;
  readonly unresolved: Locator;
  /** El cuadro abierto; si hay uno sobre otro, el de arriba. */
  readonly dialog: Locator;
  readonly startTitle: Locator;

  constructor(page: Page) {
    this.page = page;
    this.header = page.getByRole('banner');
    this.urgent = this.header.getByRole('status');
    this.queue = page.getByRole('table', { name: /^Primero la categoría/ });
    this.title = page.locator('#titulo');
    this.ended = page.getByRole('region', { name: 'Turno terminado' });
    this.untriaged = page.getByRole('region', { name: 'Esperando triage' });
    this.unresolved = page.getByRole('region', { name: 'Por aclarar' });
    this.dialog = page.getByRole('dialog').last();
    this.startTitle = page.getByRole('heading', { name: /^Quién sigue/ });
  }

  async open(turn: Turn, view = ''): Promise<void> {
    await this.page.goto(`/${view}#turno=${turn.id}`);
    await expect(this.title).toBeAttached();
  }

  /** La pestaña a la vista: arriba en escritorio, abajo si la pantalla es angosta. */
  tab(name: ViewName): Locator {
    return this.page
      .getByRole('navigation', { name: /^Vistas/ })
      .getByRole('link', { name: new RegExp(`\\b${name}\\b`) })
      .filter({ visible: true });
  }

  async goTo(name: ViewName): Promise<void> {
    await this.tab(name).click();
    await expect(this.title).toHaveText(name);
  }

  row(patientId: string): Locator {
    return this.queue.locator(`[data-row="${patientId}"]`);
  }

  /** Filas de personas, sin los títulos de grupo. */
  get rows(): Locator {
    return this.queue.locator('[data-row]');
  }

  patients(): Promise<string[]> {
    return this.rows.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row') ?? ''));
  }

  code(patientId: string, scope: Page | Locator = this.queue): Locator {
    return scope.getByRole('button', { name: patientId, exact: true });
  }

  async expectTime(time: string): Promise<void> {
    await expect(this.header.getByRole('time')).toHaveText(time);
  }

  async isNarrow(): Promise<boolean> {
    return (this.page.viewportSize()?.width ?? 0) < 1280;
  }

  async openMore(): Promise<Locator> {
    await this.header.getByRole('button', { name: 'Más', exact: true }).click();
    return this.page.getByRole('dialog', { name: 'Más' });
  }

  /** Reproducir, avanzar y la caída: en la barra, o en «Más» si la pantalla es angosta. */
  async controls(): Promise<Locator> {
    if (await this.isNarrow()) return this.openMore();
    return this.page.getByRole('region', { name: 'Barra Demostración' });
  }

  /** Avanzar hasta, enviar un evento y cargar un archivo. */
  async tools(): Promise<Locator> {
    if (await this.isNarrow()) return this.openMore();
    await this.page.getByRole('button', { name: 'Demostración' }).click();
    return this.page.getByRole('region', { name: 'Demostración', exact: true });
  }

  async openPatient(patientId: string, scope: Page | Locator = this.queue): Promise<void> {
    await this.code(patientId, scope).click();
    await expect(this.dialog.getByRole('heading', { name: 'Historial' })).toBeVisible();
  }

  /** Elige una opción de un cuadro: se pulsa su etiqueta, que es lo que se ve. */
  async choose(name: RegExp): Promise<void> {
    const option = this.page.getByRole('radio', { name });
    await this.dialog.locator('label').filter({ has: option }).click();
    await expect(this.dialog.getByRole('radio', { name })).toBeChecked();
  }

  /** Corta la red y adelanta el reloj del navegador hasta que la pantalla deja de dar fe. */
  async goOffline(): Promise<void> {
    await this.page.clock.install({ time: Date.now() });
    await this.page.context().setOffline(true);
    await this.page.clock.fastForward(STALE_MS);
    await expect(this.header).toHaveAttribute('data-health', 'stale');
  }

  async goOnline(): Promise<void> {
    await this.page.context().setOffline(false);
    await expect(this.header).not.toHaveAttribute('data-health', 'stale');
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

/** Partes que obligarían a desplazarse hacia el lado: la página, un cuadro o una lista. */
export function sidewaysOverflow(page: Page, width: number): Promise<string[]> {
  return page.evaluate((limit) => {
    const page = document.documentElement;
    const parts = [...document.querySelectorAll('dialog, .scroll')];
    return [
      ...(page.scrollWidth > limit ? [page] : []),
      ...parts.filter((part) => part.scrollWidth > part.clientWidth + 1),
    ].map((part) => `${part.tagName} ${part.className}: ${part.scrollWidth} px`);
  }, width);
}

/**
 * Textos a la vista que algo corta y que nadie puede alcanzar: los que un elemento recorta, con o sin
 * puntos suspensivos, y los que se salen de la ventana. Lo que se desplaza por sí mismo no cuenta.
 */
export function cutTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const cut: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const parent = node.parentElement;
      if (!text || !parent?.checkVisibility({ visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const { left, right, top, bottom, width } = range.getBoundingClientRect();
      if (width === 0) continue;
      let reach = { x: false, y: false };
      let problem = '';
      for (let box: Element | null = parent; box && !problem; box = box.parentElement) {
        const style = getComputedStyle(box);
        // Solo para el lector de pantalla.
        if (style.clipPath !== 'none') {
          problem = 'hidden';
          break;
        }
        const area = box.getBoundingClientRect();
        const scrolls = (value: string) => value === 'auto' || value === 'scroll';
        const clips = (value: string) => value === 'hidden' || value === 'clip';
        if (
          !reach.x &&
          clips(style.overflowX) &&
          (right > area.right + 1 || left < area.left - 1)
        ) {
          problem = `${box.tagName}.${box.className}`;
        }
        if (
          !reach.y &&
          clips(style.overflowY) &&
          (bottom > area.bottom + 3 || top < area.top - 3)
        ) {
          problem = `${box.tagName}.${box.className}`;
        }
        reach = {
          x: reach.x || (scrolls(style.overflowX) && box.scrollWidth > box.clientWidth + 1),
          y: reach.y || scrolls(style.overflowY),
        };
      }
      if (problem === 'hidden') continue;
      if (!problem && !reach.x && (right > innerWidth + 1 || left < -1)) problem = 'window';
      if (problem) cut.push(`${problem}: ${text}`);
    }
    return cut;
  });
}

/** Faltas de accesibilidad, con los elementos que las tienen. */
export async function axeViolations(page: Page): Promise<string[]> {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(', ')}`);
}
