import { expect, test } from 'vitest';
import type { TriageSummary } from '../../src/contract.ts';
import { emptyTurn, officialTurn, triage, waiting } from './support.ts';

const brief = ({ excedidos, esperando, mas_excedida, proxima_a_exceder }: TriageSummary) => [
  excedidos,
  esperando,
  mas_excedida,
  proxima_a_exceder,
];

test('por categoría de triage: cuántas excedidas, la que más y la próxima, en la jornada de ejemplo', () => {
  const turn = officialTurn();
  const at = (hour: string) => turn.advanceTo(hour).resumen.por_triage.map(brief);
  expect(at('11:05')).toEqual([
    [0, 0, null, null],
    [4, 4, 'PAC-225', null],
    [5, 6, 'PAC-204', 'PAC-241'],
    [3, 9, 'PAC-207', 'PAC-228'],
    [2, 7, 'PAC-210', 'PAC-222'],
  ]);
  expect(at('12:00')).toEqual([
    [0, 0, null, null],
    [3, 3, 'PAC-225', null],
    [4, 7, 'PAC-204', 'PAC-245'],
    [5, 10, 'PAC-207', 'PAC-102'],
    [2, 5, 'PAC-210', 'PAC-227'],
  ]);
  expect(at('17:14')).toEqual([
    [1, 1, 'PAC-290', null],
    [6, 6, 'PAC-225', null],
    [11, 13, 'PAC-204', 'PAC-292'],
    [10, 17, 'PAC-207', 'PAC-278'],
    [6, 10, 'PAC-210', 'PAC-261'],
  ]);
});

test('la más excedida y la próxima son las que más esperan, a cualquier hora de la jornada', () => {
  const turn = officialTurn();
  for (const hour of ['07:30', '09:00', '10:20', '13:45', '15:00', '18:30']) {
    const { cola, resumen } = turn.advanceTo(hour);
    for (const row of resumen.por_triage) {
      const inCategory = cola.filter(({ categoria_triage }) => categoria_triage === row.categoria);
      const longest = (isOverdue: boolean) =>
        inCategory
          .filter(({ excedido_min }) => excedido_min > 0 === isOverdue)
          .toSorted((a, b) => b.espera_min - a.espera_min)[0]?.espera_min;
      const waitOf = (name: string | null) =>
        cola.find(({ paciente_id }) => paciente_id === name)?.espera_min;
      expect([waitOf(row.mas_excedida), waitOf(row.proxima_a_exceder)]).toEqual([
        longest(true),
        longest(false),
      ]);
    }
  }
});

test('siempre van las cinco, con su objetivo; quien subió por espera sigue en la suya', () => {
  const turn = emptyTurn();
  turn.send(...waiting('P', '06:00', 3), triage('sin-llegada', '06:00', 1, 'Q'));
  const { resumen } = turn.advanceTo('08:30');
  expect(resumen.por_categoria[1]).toMatchObject({ categoria: 2, esperando: 1 });
  expect(resumen.por_triage).toEqual([
    {
      categoria: 1,
      objetivo_min: 0,
      esperando: 0,
      excedidos: 0,
      mas_excedida: null,
      proxima_a_exceder: null,
    },
    {
      categoria: 2,
      objetivo_min: 10,
      esperando: 0,
      excedidos: 0,
      mas_excedida: null,
      proxima_a_exceder: null,
    },
    {
      categoria: 3,
      objetivo_min: 60,
      esperando: 1,
      excedidos: 1,
      mas_excedida: 'P',
      proxima_a_exceder: null,
    },
    {
      categoria: 4,
      objetivo_min: 120,
      esperando: 0,
      excedidos: 0,
      mas_excedida: null,
      proxima_a_exceder: null,
    },
    {
      categoria: 5,
      objetivo_min: 240,
      esperando: 0,
      excedidos: 0,
      mas_excedida: null,
      proxima_a_exceder: null,
    },
  ]);
});
