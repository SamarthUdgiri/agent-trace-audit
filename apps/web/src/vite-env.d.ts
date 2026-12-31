/// <reference types="vite/client" />

declare const __REPORT_MODE__: boolean;

declare module "*.html?raw" {
  const htmlContent: string;
  export default htmlContent;
}
