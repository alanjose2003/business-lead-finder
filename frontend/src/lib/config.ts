// Same-origin proxy endpoint: handled by Vite dev server locally and Netlify Functions in production.
export const API_URL = "/api/gas";
export const GOOGLE_CLIENT_ID: string =
  import.meta.env.VITE_GOOGLE_CLIENT_ID || "1066878048732-3ivu6krt8vmiu6r9bq2gpii0mj4j5adk.apps.googleusercontent.com";
