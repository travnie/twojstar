// Shared dispatch from Files to a specialist workspace (PDF tools, text editor,
// DOCX converter). The consumer cancels the event and sets detail.openPromise.

/** @typedef {{ mode: string, event: string, label: string }} ToolAction */
/** @typedef {(message: string, failed?: boolean) => void} DispatchStatus */
/** @typedef {{ dispatchEvent: (event: Event) => boolean }} DispatchDoc */
/** @typedef {{ open: boolean, close: () => void }} DispatchSheet */

/**
 * @param {ToolAction} action
 * @param {File} file full file bytes, never a truncated preview source
 * @param {{ doc: DispatchDoc, sheet?: DispatchSheet | null, setStatus: DispatchStatus }} options
 * @returns {Promise<boolean>} true when the tool accepted and opened the file
 */
export async function dispatchToTool(action, file, { doc, sheet = null, setStatus }) {
  try {
    /** @type {CustomEvent<{ file: File, openPromise: Promise<any> | null }>} */
    const request = new CustomEvent(action.event, {
      cancelable: true,
      detail: { file, openPromise: null },
    });
    if (doc.dispatchEvent(request)) {
      setStatus("The selected tool is not ready. Try again.", true);
      return false;
    }
    if (!request.detail.openPromise) {
      setStatus("The selected tool did not acknowledge opening.", true);
      return false;
    }
    const result = await request.detail.openPromise;
    if (!result?.ok) {
      setStatus(result?.error || "File opening was canceled.", !result?.cancelled);
      return false;
    }
    if (sheet?.open) sheet.close();
    doc.dispatchEvent(new CustomEvent("docbench:activate-workspace", {
      detail: { mode: action.mode, focus: true },
    }));
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    setStatus(message || "Could not open this file.", true);
    return false;
  }
}
