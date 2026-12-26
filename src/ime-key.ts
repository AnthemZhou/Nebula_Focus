/** Some WebKit versions end composition before the confirming keydown.
 * The legacy 229 signal is the last fallback on those keyboards only. */
export function isImeKey(event:KeyboardEvent) {
  return event.isComposing || event.key==='Process' || event.keyCode===229;
}
