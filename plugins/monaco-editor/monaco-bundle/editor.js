import * as monacoApi from "monaco-editor/editor/editor.api.js";
import "monaco-editor/editor/editor.main.js";
// bb-fork(bsl-nav): register BSL inside the checked Monaco bundle.
import { registerBslLanguage } from "../lib/bsl-language.fork";

registerBslLanguage(monacoApi);

export * as monaco from "monaco-editor/editor/editor.api.js";
