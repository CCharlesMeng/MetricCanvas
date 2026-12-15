import { describe, expect, it } from 'vitest';
import { compositeCardFlow } from '../src/components/composite-card/flow';

interface DividerPosition {
  row: number;
  above: boolean;
  before: boolean;
}

/** 只看分隔线那三位:位置由落位派生,断言因此写在落位上而不是坐标上。 */
function dividers(spans: number[]): DividerPosition[] {
  return compositeCardFlow(spans).map(
    (slot): DividerPosition => ({
      row: slot.row,
      above: slot.precededByRow,
      before: slot.precededInRow,
    }),
  );
}

describe('compositeCardFlow · 12 列自动流落位', (): void => {
  it('装得下就同行,装不下整个移到下一行,本行剩下的列空着', (): void => {
    expect(compositeCardFlow([4, 4, 3]).map((slot): number => slot.row)).toEqual([0, 0, 0]);
    // 4 + 4 + 5 > 12:第三个整体下行,第一行右侧空出四列
    expect(compositeCardFlow([4, 4, 5]).map((slot): number => slot.row)).toEqual([0, 0, 1]);
  });

  it('概览页那张卡:一个满宽加两个半宽,写成两行', (): void => {
    expect(compositeCardFlow([12, 6, 6]).map((slot): number => slot.row)).toEqual([0, 1, 1]);
  });

  it('清单页那张 2×2:四个半宽正好两行两列', (): void => {
    expect(compositeCardFlow([6, 6, 6, 6]).map((slot): number => slot.row)).toEqual([0, 0, 1, 1]);
  });

  it('声明值超出栅格时夹到 12,并且不因此换到空行的下一行', (): void => {
    expect(compositeCardFlow([99])).toEqual([
      {
        row: 0,
        span: 12,
        precededInRow: false,
        followedInRow: false,
        precededByRow: false,
      },
    ]);
  });

  it('声明值小于一列时夹到 1', (): void => {
    expect(compositeCardFlow([0, -3]).map((slot): number => slot.span)).toEqual([1, 1]);
  });
});

describe('compositeCardFlow · 分隔线位置由结构派生', (): void => {
  it('行与行之间画横线,同一行相邻子组件之间画竖线', (): void => {
    expect(dividers([12, 6, 6])).toEqual([
      { row: 0, above: false, before: false },
      { row: 1, above: true, before: false },
      { row: 1, above: true, before: true },
    ]);
  });

  it('2×2 分格:第二行两个都带横线,每行的第二个带竖线', (): void => {
    expect(dividers([6, 6, 6, 6])).toEqual([
      { row: 0, above: false, before: false },
      { row: 0, above: false, before: true },
      { row: 1, above: true, before: false },
      { row: 1, above: true, before: true },
    ]);
  });

  it('只有一个子组件时一条线都不画', (): void => {
    expect(dividers([12])).toEqual([{ row: 0, above: false, before: false }]);
  });

  it('在中间插入一个子组件不需要改别人的声明,线位自己跟着落位走', (): void => {
    const before = dividers([6, 6]);
    const after = dividers([6, 6, 6]);

    // 原来的两个仍在第一行、仍只有第二个带竖线;新来的落到第二行并带上横线
    expect(after.slice(0, 2)).toEqual(before);
    expect(after[2]).toEqual({ row: 1, above: true, before: false });
  });

  it('横线只向行内有邻居的那一侧跨过列间距,相邻两段因此连成一条', (): void => {
    expect(
      compositeCardFlow([12, 6, 6]).map((slot): boolean[] => [
        slot.precededInRow,
        slot.followedInRow,
      ]),
    ).toEqual([
      [false, false],
      [false, true],
      [true, false],
    ]);
  });
});
