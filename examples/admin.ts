import { QwenWorkAdmin } from '../src/admin/index.js';

// Obtain apiKey from your server's secret configuration; never send it to a browser.
export async function listUsers(baseURL: string, apiKey: string) {
  const admin = new QwenWorkAdmin({ baseURL, apiKey });
  const users = [];
  for await (const user of admin.users.iterate({ page_size: 50 })) users.push(user);
  return users;
}

// qid must come from an identity mapping already trusted by your application.
export async function issueUserToken(baseURL: string, apiKey: string, qid: string) {
  return new QwenWorkAdmin({ baseURL, apiKey }).appUserTokens.create({ qid });
}
