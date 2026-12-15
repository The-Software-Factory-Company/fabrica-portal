// Posts the portal's forms as a browser without JavaScript would (progressive
// enhancement of Server Actions), so the HTTP tests go through the real forms.
import { inject } from "vitest";

export const baseUrl = inject("baseUrl");

function decodeHtml(value: string): string {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

// Hidden fields of the first form on the page that contains a field with this name
// (or of the first form, when no name is given).
export async function formFields(path: string, cookie?: string, fieldName?: string): Promise<FormData> {
  const html = await (await fetch(`${baseUrl}${path}`, { headers: cookie ? { cookie } : {} })).text();
  const forms = [...html.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/g)].map((match) => match[1]);
  const form = (fieldName ? forms.find((body) => body.includes(`name="${fieldName}"`)) : forms[0]) ?? "";
  const data = new FormData();
  for (const [, name, value] of form.matchAll(/<input type="hidden" name="([^"]+)"(?: value="([^"]*)")?\/>/g)) {
    data.append(name, decodeHtml(value ?? ""));
  }
  return data;
}

export async function postForm(path: string, data: FormData, cookie?: string): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    body: data,
    redirect: "manual",
    headers: { origin: baseUrl, ...(cookie ? { cookie } : {}) },
  });
}
