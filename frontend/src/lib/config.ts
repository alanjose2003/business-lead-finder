// Public identifiers (not secrets). Netlify environment variables override these.
export const API_URL: string =
  import.meta.env.VITE_API_URL || "https://script.google.com/macros/s/AKfycbx1iVRTGQLLC-4uKsjKPDEvyoG55EIYmP4iBtdGDpohvJ5_cOLNXp39657ZSxrp3ddgkg/exec";
export const GOOGLE_CLIENT_ID: string =
  import.meta.env.VITE_GOOGLE_CLIENT_ID || "1066878048732-3ivu6krt8vmiu6r9bq2gpii0mj4j5adk.apps.googleusercontent.com";
