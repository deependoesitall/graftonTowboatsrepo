// src/lib/contact-spam.ts
//
// The soft gate for the website contact form: cold SEO / sales-pitch templates
// are saved but not emailed to staff. Kept out of the route file so it can be
// unit-tested against the real pitches that reached the inbox.
//
// THE RULE THAT MATTERS MOST: a real customer must never be parked. Order of
// checks is therefore
//   1. HARD spam phrases (SEO, rankings, "first page of Google", link building…).
//      No customer says these to a towboat grocery company, so they park even
//      if the pitch drops a boat word to look local.
//   2. Customer words (boat, vessel, towboat, barge, groceries, order, delivery,
//      crew, Grafton…). Any hit and the message passes — whatever else it says.
//      "I came across your website, do you deliver to boats?" is a customer.
//   3. Only then the softer pitch wording ("came across your site", "send it
//      over", "easy wins", a pitch email address…), which needs two hits
//      (or a pitch-style email address).

/** Phrases only a marketing pitch uses. Park on any one of these. */
const HARD_SPAM: RegExp[] = [
  /\bseo\b/,
  /search engine optimi[sz]ation/,
  /\b(first|1st|top) page (of|on) google\b/,
  /\bpage (one|1) (of|on) google\b/,
  /\bgoogle (rank|ranking|rankings|search results|maps ranking|visibility)\b/,
  /\branking (issues|problems|drop|factors)\b/,
  /\borganic (traffic|search|reach)\b/,
  /\bback-?links?\b/,
  /\blink[- ]building\b/,
  /\bguest post/,
  /\b(website|web site|site) (audit|review|redesign|revamp|makeover)\b/,
  /\baudit of your (site|website|web site)\b/,
  /\b(brief|short|quick|free|detailed) (seo |website |site )?(audit|audit report)\b/,
  /\bdigital marketing\b/,
  /\bweb (design|development) (agency|services|company)\b/,
  /\b(get|generate|bring in|attract) (you )?(more|new|quality) (leads|customers|clients|traffic)\b/,
  /\blead generation\b/,
  /\bgrow your (online|business|brand|sales)\b/,
  /\bboost your (rankings?|traffic|sales|visibility)\b/,
  /\bimprove your (google|search|website|site|ranking|online)\b/,
  /\bconversion rate\b/,
  /\bfree (website |site )?(review|audit|mockup|consultation)\b/,
  /\bpartnership opportunity\b/,
  /\bdigital marketing agency\b/,
];

/**
 * Words a real enquiry to a towboat grocery and crew-change business uses.
 * Deliberately generous: wrongly parking a customer costs an account, wrongly
 * letting a pitch through costs Jen five seconds.
 */
const CUSTOMER_WORDS = new RegExp(
  '\\b(' + [
    'groceries', 'grocery', 'provisions', 'galley', 'cook', 'cooks',
    'vessel', 'vessels', 'boat', 'boats', 'towboat', 'towboats', 'tow boat', 'tow boats', 'towing',
    'barge', 'barges', 'fleet', 'deckhand', 'deckhands', 'captain', 'captains', 'pilot', 'crew', 'crews',
    'crew change', 'crew changes', 'mile marker', 'lock and dam', 'dock', 'docks', 'dockside', 'fuel',
    'deliver', 'delivers', 'delivery', 'deliveries', 'delivered', 'deliver to',
    'orders?', 'ordering', 'ordered',
    'grafton', 'sinclair', 'sinclairs', 'sinclair\'s', 'illinois river', 'mississippi', 'upbound', 'downbound',
    'cash advance', 'cash advances', 'invoice', 'invoices', 'accounting', 'accounts payable',
    'supplies', 'eta',
  ].join('|') + ')\\b',
  'i',
);
/** "in order to" is everyday English, not a customer order. */
const IN_ORDER_TO = /\bin order (to|for)\b/gi;
const ACCOUNT_SETUP = /\b(open|set ?up|create|start)\b[^.?!]{0,24}\baccount\b/i;

export function hasCustomerWords(message: string, vessel = ''): boolean {
  const text = `${message}\n${vessel}`.replace(IN_ORDER_TO, ' ');
  return CUSTOMER_WORDS.test(text) || ACCOUNT_SETUP.test(text);
}

/** Pitch-flavoured wording that, alone, proves little. Two of these (no customer words) park. */
const SOFT_SPAM: RegExp[] = [
  /\bcame across (your|the)\b/,
  /\b(took|had|taken) a (quick )?look at your (site|website|web site)\b/,
  /\b(checked|visited|reviewed|looked at) your (site|website|web site)\b/,
  /\bnoticed (a few|a couple|some|several)( of)? (easy |quick |simple )?(things|wins|issues|areas|problems|ways)\b/,
  /\bspotted (a few|a couple|some)( of)? (things|issues|areas|problems)\b/,
  /\bnoticed your (site|website|web site)\b/,
  /\b(few|couple of|some) (easy|quick|simple) wins\b/,
  /\beasy wins\b/,
  /\bquick wins\b/,
  /\bsend (it|them|this|that|these|those|the (report|audit|notes|details|breakdown))? ?over\b/,
  /\bshare (a|my|the|our) (short|quick|brief|free)? ?(audit|report|breakdown|notes|suggestions|overview)\b/,
  /\bpractical suggestions\b/,
  /\b(few|some|quick) (quick )?notes\b/,
  /\bworth (looking|fixing)\b/,
  /\bno (pitches|pitch|obligations?|strings)\b/,
  /\bjust (a )?(helpful|quick) (breakdown|overview|summary)\b/,
  /\breply me\b/,
  /\bwould you like me to send\b/,
  /\blet me know if you'?d like me to\b/,
  /\bwant me to send\b/,
];

const PITCH_EMAIL = /digital@|\.digital@|seo@|marketing@|leads@|\.seo@/i;

const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u2013\u2014]/g, '-');

/** Soft-gate cold SEO / sales-pitch templates. Real customer enquiries never get parked. */
export function isSalesPitchTemplate(message: string, name: string, email: string, vessel = ''): boolean {
  const msg = norm(message);
  const blob = norm(`${name}\n${email}\n${message}`);

  // 1. Phrases only a pitch uses.
  if (HARD_SPAM.some(re => re.test(blob))) return true;

  // 2. Anything that sounds like a boat or a customer passes.
  if (hasCustomerWords(msg, vessel)) return false;

  // 3. Softer pitch wording, only with no customer words at all.
  if (PITCH_EMAIL.test(email)) return true;
  return SOFT_SPAM.filter(re => re.test(blob)).length >= 2;
}

/** The note the contact route writes on a row it parked. */
export const PARKED_NOTE = 'parked: sales-pitch template (not emailed to staff)';

/** Was this stored row parked, or would today's gate park it? (Older pitches predate the gate.) */
export function isSpamRow(row: {
  name: string; email: string | null; message: string; vessel?: string | null; email_error?: string | null;
}): boolean {
  if ((row.email_error || '').startsWith('parked:')) return true;
  return isSalesPitchTemplate(row.message, row.name, row.email || '', row.vessel || '');
}
