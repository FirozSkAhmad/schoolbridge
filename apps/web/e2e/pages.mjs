/**
 * Opens every page of the staff app in a real browser, against a running production build, and fails
 * if any page crashes. CI runs it on every push.
 *
 *   node apps/web/e2e/pages.mjs http://localhost:4100
 *
 * Registers a new school, adds a floor, a class and a student through the API, then logs in through
 * the login page as the principal and clicks through the side menu. CHROMIUM_PATH picks a browser
 * other than Playwright's own.
 */
import { chromium } from 'playwright';

const base = (process.argv[2] ?? 'http://localhost:4100').replace(/\/$/, '');
const phone = `98${String(Date.now()).slice(-8)}`;
const password = 'e2e-pass-1234';
const failures = [];

async function call(method, path, token, body) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

// A school with one floor, one class and one student, like a principal's first few minutes.
const { accessToken } = await call('POST', '/auth/register', null, { schoolName: 'E2E Public School', city: 'Hyderabad', principalName: 'E2E Principal', phone, password });
const floor = await call('POST', '/floors', accessToken, { name: 'Ground floor' });
await call('POST', '/sections/bulk', accessToken, { grades: ['5'], names: ['A'], floorId: floor._id });
const [section] = await call('GET', '/sections', accessToken);
await call('POST', '/students', accessToken, {
  admissionNo: 'E1',
  rollNo: 1,
  name: 'Test Student',
  sectionId: section._id,
  guardians: [{ name: 'Test Parent', relation: 'Mother', phone: `97${phone.slice(2)}` }],
});

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
// Current Chrome returns a promise from scrollTo() and friends; behave the same whatever browser runs this.
await page.addInitScript(() => {
  for (const proto of [Element.prototype, Window.prototype]) {
    for (const name of ['scroll', 'scrollTo', 'scrollBy', 'scrollIntoView']) {
      const original = proto[name];
      if (original) {
        proto[name] = function (...args) {
          original.apply(this, args);
          return Promise.resolve();
        };
      }
    }
  }
});
let current = 'login';
page.on('pageerror', (e) => failures.push(`${current}: ${e.message}`));

/** Give the page time to load its data and re-render (most crashes come on the second render). */
async function checkPage(name) {
  current = name;
  await page.locator('main h1').first().waitFor();
  await page.waitForTimeout(2000);
  const crashed = page.getByText('This page did not load properly');
  if (await crashed.count()) {
    failures.push(`${name}: crashed (${await crashed.locator('xpath=..').locator('p').last().innerText()})`);
    return false;
  }
  return true;
}

await page.goto(base);
await page.getByPlaceholder('98765 43210').fill(phone);
await page.locator('input[type=password]').fill(password);
await page.getByRole('button', { name: 'Log in' }).click();
await page.getByText('Set up your school').waitFor();
await checkPage('Home');

// Pages that are not in the side menu: taking attendance and the password page.
await page.getByText('Class 5-A').first().click();
console.log(`${(await checkPage('Take attendance')) ? '✓' : '✗'} Take attendance`);
await page.getByRole('link', { name: 'Password' }).click();
console.log(`${(await checkPage('Your account')) ? '✓' : '✗'} Your account`);

const links = await page.locator('aside nav a').allInnerTexts();
for (const label of links) {
  await page.locator('aside nav a', { hasText: label }).first().click();
  console.log(`${(await checkPage(label)) ? '✓' : '✗'} ${label}`);
}

// The parent chat: the bot answers, and new messages scroll into view.
await page.locator('aside nav a', { hasText: 'WhatsApp preview' }).click();
if (await checkPage('WhatsApp preview')) {
  try {
    await page.getByPlaceholder(/Type a message/).fill('Hi');
    await page.getByRole('button', { name: 'Send', exact: true }).click({ timeout: 5000 });
    await page.getByText(/Namaste Test Parent/).first().waitFor({ timeout: 10000 });
  } catch (e) {
    failures.push(`WhatsApp preview chat: ${e.message.split('\n')[0]}`);
  }
  console.log(`${(await checkPage('WhatsApp preview chat')) ? '✓' : '✗'} WhatsApp preview chat`);
}

await browser.close();
if (failures.length) {
  console.error(`\n${failures.length} problem(s):\n${failures.map((f) => `  ✗ ${f}`).join('\n')}`);
  process.exit(1);
}
console.log(`\nEvery page loads (${links.length} in the side menu, plus attendance and account).`);
