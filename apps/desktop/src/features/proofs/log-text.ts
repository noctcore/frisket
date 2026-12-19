/** Terminal escape sequences: colours and cursor moves (CSI) and titles or links (OSC). */
// eslint-disable-next-line no-control-regex -- matching the escape character is the point
const ESCAPES = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[@-Z\\-_])/g;

/** A log line as text: terminal colour and cursor codes removed, so it reads (and is read) clean. */
export function plainLogLine(line: string): string {
  return line.replace(ESCAPES, '');
}

/** A sentence for the UI: the first letter in capitals and a closing full stop. */
export function asSentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return trimmed;
  const capital = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}
