// main.js: the page's entry point, loaded as <script type="module"> by index.html.
//
// Module scripts run after the document is parsed, so every element the
// controller looks up already exists.
import { startApp } from "./app.js";

startApp(document, window);
