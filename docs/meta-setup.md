# Turning on real WhatsApp

Everything in SchoolBridge runs without a Meta account (`WHATSAPP_MODE=mock`). This is what to do when you want real messages. Nothing in the code changes — only environment variables.

Start this early. Template approval usually takes minutes to a few hours, and business verification can take days.

**The short version.** Only step 1 needs the Meta dashboard. Once the five values from it are in `apps/api/.env`, one command does steps 2 and most of 3:

```bash
npm run whatsapp -- setup                    # checks the token, connects webhooks, submits all templates
npm run whatsapp -- templates                # run again later to see approval status
npm run whatsapp -- test +9198XXXXXXXX       # Meta's hello_world to your own phone
```

## 1. Create the app (15 minutes, free)

1. Go to [developers.facebook.com/apps](https://developers.facebook.com/apps) → **Create App**.
2. **App details**: name `SchoolBridge`, your contact email → **Next**.
3. **Use cases**: pick **Connect with customers through WhatsApp** → **Next**.
4. **Business**: choose your business portfolio, or **Create a business portfolio** (your name or your company's; it can be renamed later) → **Next** → **Create app**. Meta may ask for your Facebook password.
5. On the app's dashboard, open **Use cases → Customize** (or **WhatsApp → API Setup** in the left menu). Meta creates a **test phone number** for you, free.
6. On **API Setup**, under **Send and receive messages**:
   - **To** → **Manage phone number list** → add your own WhatsApp number and confirm the code Meta sends. Up to 5 numbers; the test number can only message these. These go in `WHATSAPP_ALLOWED_RECIPIENTS`.
   - Copy **Phone number ID** → `WHATSAPP_PHONE_NUMBER_ID`.
   - Copy **WhatsApp Business Account ID** → `WHATSAPP_BUSINESS_ACCOUNT_ID`.
   - **Generate access token** gives a 24-hour token → `WHATSAPP_ACCESS_TOKEN` for a first try (replace it with a permanent one below).
7. **App settings → Basic → App secret → Show** → `WHATSAPP_APP_SECRET`. This is what the server uses to verify that webhooks really came from Meta.

The two IDs are not secret. The token and the app secret are: keep them in `.env` or the host's secret settings, never in chat, email or the repository.

### A token that does not expire

The 24-hour token is only good for trying things out. For a real deployment:

1. [business.facebook.com](https://business.facebook.com) → **Business settings → Users → System users** → **Add**, name it something like `schoolbridge-api`, role **Admin**.
2. **Add assets** → your app and your WhatsApp Business Account, with full control.
3. **Generate new token** → pick the app → permissions `whatsapp_business_messaging` and `whatsapp_business_management` → choose **Never expires**.
4. That token is `WHATSAPP_ACCESS_TOKEN`. It is a password for your school's WhatsApp — keep it in the host's secret store, never in the repository.

## 2. Submit the message templates

Any message the school *starts* (an absence alert, a result, a notice) must use an approved template. Replies to a parent's own message within 24 hours are free-form and free.

**Easiest:** `npm run whatsapp -- templates` submits all of them through the API, with sample values filled in, and prints each one's approval status. Run it again later to check.

By hand instead: in **WhatsApp Manager → Message templates → Create template**, create these with these exact names. The body text must match `apps/api/src/services/whatsapp/templates.ts`, because the code fills `{{1}}`, `{{2}}` … in order.

**absence_alert** — category **Utility**, language English
> Dear Parent, {{1}} of Class {{2}} was marked absent today, {{3}}. If this is a mistake, please contact the class teacher. – {{4}}

Buttons: two **Quick reply** buttons, `Check attendance` and `Talk to school`.
Sample values for review: `Ravi Kumar`, `5-B`, `5 Oct 2026`, `Sunrise Public School`.

**result_published** — Utility
> Dear Parent, {{1}}'s {{2}} results are now available. Tap below to view the report card. – {{3}}

Button: one **Quick reply**, `View report card`.

**school_notice** — Utility
> Notice from {{1}}: {{2}}. Reply NOTICES to see all recent notices.

**late_arrival** — Utility (optional, not sent by the MVP yet)
> Dear Parent, {{1}} reached school late today at {{2}}. – {{3}}

**login_otp** — category **Authentication**, for staff login codes
> {{1}} is your verification code.

Meta's authentication category has its own fixed format; follow the wizard and add the **Copy code** button. Until this one is approved, staff can log in with a password instead.

**Keeping notices in Utility.** Meta decides the category, and a notice that reads like promotion gets reclassified as Marketing, which costs roughly seven times more. Keep notices factual and about schooling: holidays, exam dates, PTMs, fee due dates. Avoid "Admissions open!", greetings and anything with an exclamation mark.

If a template is rejected, the reason is on the template's page. Usual causes: a variable at the very start or end of the body, placeholder-looking sample values, or a category mismatch. Edit and resubmit — it does not cost anything.

## 3. Point the webhook at your server

The webhook is how parent replies and delivery statuses reach SchoolBridge. It needs a public HTTPS URL. Locally, `ngrok http 4000` gives you one; otherwise use your deployed API.

1. **WhatsApp → Configuration → Edit** webhook.
2. **Callback URL**: `https://your-api-host/webhooks/whatsapp`
3. **Verify token**: any random string, the same one you put in `WHATSAPP_VERIFY_TOKEN`.
4. Click **Verify and save** — the server answers Meta's handshake automatically.
5. **Manage** → subscribe to the **messages** field. That one field covers inbound messages and delivery statuses.
6. `npm run whatsapp -- subscribe` connects the app to your business account so those events are actually delivered (`setup` already did this).

On Render the verify token is generated for you: copy `WHATSAPP_VERIFY_TOKEN` from the service's **Environment** tab into the webhook form.

## 4. Switch the server over

```bash
WHATSAPP_MODE=cloud
WHATSAPP_PHONE_NUMBER_ID=...      # from API Setup
WHATSAPP_BUSINESS_ACCOUNT_ID=...  # from API Setup (only the setup script uses it)
WHATSAPP_ACCESS_TOKEN=...         # system user token
WHATSAPP_APP_SECRET=...           # App settings → Basic
WHATSAPP_VERIFY_TOKEN=...         # same string as in the webhook form
WHATSAPP_ALLOWED_RECIPIENTS=+919876543210,+919876543211
```

While `WHATSAPP_ALLOW_ALL_RECIPIENTS` is false (the default), the server refuses to message any number outside `WHATSAPP_ALLOWED_RECIPIENTS` and records the refusal in the WhatsApp log. Keep it that way for all testing. Only when the school is genuinely going live do you set `WHATSAPP_ALLOW_ALL_RECIPIENTS=true` and clear the list.

Check it end to end: put your own number on a test student as the parent, mark that student absent, wait out the grace window, and the alert should arrive on your phone. Then reply to it and the bot menu should come back.

## 5. The school's own number

The test number is fine for a demo, but the pilot needs the school's number and no 5-recipient limit.

1. **Business verification** in Business Manager: upload proof of the school's registration and an address document. Days, sometimes a week — start it while you are still building.
2. **Add a phone number** in WhatsApp Manager. It must be a number that is **not already on WhatsApp** (if it is, delete that WhatsApp account first and wait a few hours). A landline works if it can receive the verification call.
3. Set the **display name** parents will see, usually the school's name. It needs approval and must match the business.
4. New numbers start at 250 business-initiated conversations per 24 hours. The tier rises automatically with good quality and volume. A 400-student school sends well under that for daily absence alerts, but a whole-school notice to 400 parents on day one may be throttled — send the first school-wide notice in the evening, or raise the tier first with a few days of alerts.
5. Watch **quality rating** in WhatsApp Manager. Parents marking messages as spam lowers it and eventually blocks sending. This is the main reason to message only parents who have given consent, and to keep notices few and factual.

## 6. Consent

Meta's policy and India's DPDP Act both require that parents agreed to be messaged. SchoolBridge records consent per parent (`whatsappOptIn`) and, with `requireOptIn` on, skips anyone without it.

Three ways to collect it, all supported:

- a signed line on the admission form or a one-page consent sheet at the pilot launch — tick **WhatsApp Consent** in the import sheet, or record it from the Students screen,
- a parent replying **YES** to the school's number,
- parents can opt out any time by replying **STOP**, which the bot handles and confirms.

## What a month costs

Roughly, for a 400-student school on utility rates (India, ~₹0.12 per delivered utility message, plus 18% GST):

| | Messages/month | Cost |
|---|---|---|
| Absence alerts (6% absent, 1 parent each, 22 days) | ~530 | ~₹64 |
| Notices (6 × 400) | 2,400 | ~₹290 |
| Results (1 exam × 400) | 400 | ~₹48 |
| Bot replies to parents | any | free |
| **Total** | ~3,330 | **~₹470 with GST** |

That is about ₹1.20 per student per month. If notices get classed as Marketing instead, add roughly ₹1,750. Check Meta's current India rate card before quoting a school.

Ways to spend less, all already in the product: alert one parent rather than both (the default), publish notices without the WhatsApp broadcast and let parents read them in the bot, and batch several small notices into one.
