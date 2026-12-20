import type { InboxMessageWire } from '@plannotator/core/inbox-types';
import { formatCount, plural } from '../format';
import { Icon } from '../icons';
import { earlierRunsLabel } from '../scheduled/thread';
import { FOLD_STEP, stillHidden, type FoldState } from './helpers';

export type EarlierPress = 'row' | 'show' | 'all';

const ignorePress = (_press: EarlierPress): void => {};

export function useEarlierUsage(_threadId: string, _counted: boolean, _folded: boolean): (press: EarlierPress) => void {
  return ignorePress;
}

/**
 * The middle fold: "↑ Show 20 earlier · N hidden" and a quiet "Show all" (only while more than a step is
 * left). The step is the fold's head, so Shift+J / Shift+K reach it as they reach a message's; Tab reaches
 * Show all. Each is a 44 px target on a phone. No key of its own.
 */
export function EarlierMessages({ run, fold, messages, stepRun, press, stepsOnly = false }: {
  run: number;
  fold: FoldState;
  messages: readonly InboxMessageWire[];
  stepRun: (run: number, all: boolean) => void;
  press: (press: EarlierPress) => void;
  /** A coordinator chat: all of a long history at once freezes the window. */
  stepsOnly?: boolean;
}) {
  const step = (all: boolean) => {
    press('show');
    stepRun(run, all);
  };
  const rest = stillHidden(fold.hidden[run]!, fold.shown[run]);
  const total = rest.length + (run === 0 ? fold.omitted ?? 0 : 0);
  const n = Math.min(FOLD_STEP, total), runs = earlierRunsLabel(rest, messages);
  return (
    <div className="ib-mfold ib-mfold-steps" data-middle-fold="" role="group" aria-label={`${plural(total, 'earlier message')} folded`}>
      <div className="ib-mfold-row">
        <button type="button" className="ib-mfold-b ib-mfold-step" data-fold-head="" data-fold-step="" onClick={() => step(false)} aria-label={`Show ${plural(n, 'earlier message')}`}>
          <span>
            <Icon name="arrowUp" size={14} />
            <span className="ib-mfold-n">{runs?.[0] ?? `Show ${formatCount(n)} earlier`}</span>{runs && <span className="ib-mfold-range">{runs[1]}</span>}
            {n < total && <span className="ib-mfold-when"> · {formatCount(total)} hidden</span>}
          </span>
        </button>
        {n < total && !stepsOnly && (
          <button type="button" className="ib-mfold-all" onClick={() => step(true)} aria-label={`Show all ${plural(total, 'earlier message')}`} data-fold-all="">
            Show all
          </button>
        )}
      </div>
    </div>
  );
}
