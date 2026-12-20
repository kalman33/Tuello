import { Diagnostic, linter, lintGutter } from '@codemirror/lint';
import { Extension } from '@codemirror/state';
import { EditorView, ViewUpdate } from '@codemirror/view';
import { findJsonProblems, JsonProblem } from './json-problems';

const PROBLEM_CLASS = 'mmn-json-problem';

/** Ne garde que nos erreurs : celles de vanilla-jsoneditor, issues de JSON.parse, sont souvent mal placées */
const onlyOurs = (diagnostics: readonly Diagnostic[]): Diagnostic[] => diagnostics.filter(({ markClass }) => markClass === PROBLEM_CLASS);

export interface JsonLintOptions {
  getMessage: (problem: JsonProblem) => string;
  /** Appelé après chaque analyse, avec le texte analysé */
  onAnalyzed: (problems: JsonProblem[], text: string) => void;
  /** Appelé quand un collage ou un dépôt a remplacé tout le document */
  onDocumentPasted: () => void;
}

/** Extension CodeMirror : souligne les erreurs du JSON et les signale dans la marge */
export function jsonLint({ getMessage, onAnalyzed, onDocumentPasted }: JsonLintOptions): Extension {
  const analyze = (view: EditorView): Diagnostic[] => {
    const text = view.state.doc.toString();
    const problems = findJsonProblems(text);
    onAnalyzed(problems, text);
    return problems.map((problem) => ({
      from: problem.from,
      to: problem.to,
      severity: 'error',
      message: getMessage(problem),
      markClass: PROBLEM_CLASS
    }));
  };
  return [
    linter(analyze, { markerFilter: onlyOurs, tooltipFilter: onlyOurs }),
    lintGutter({ markerFilter: onlyOurs, tooltipFilter: onlyOurs }),
    EditorView.updateListener.of((update) => {
      if (isDocumentPasted(update)) {
        // Une vue CodeMirror ne peut pas être modifiée pendant sa propre mise à jour
        setTimeout(onDocumentPasted);
      }
    })
  ];
}

function isDocumentPasted({ docChanged, startState, transactions }: ViewUpdate): boolean {
  const { from, to } = startState.selection.main;
  return docChanged && from === 0 && to === startState.doc.length && transactions.some((transaction) => transaction.isUserEvent('input.paste') || transaction.isUserEvent('input.drop'));
}
