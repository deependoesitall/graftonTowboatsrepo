import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSalesPitchTemplate, isSpamRow, PARKED_NOTE } from '@/lib/contact-spam';

// Real pitches that reached the contact form (contact_submissions), text as stored.
const REAL_SPAM: Array<{ label: string; name: string; email: string; message: string }> = [
  { label: 'Sep 16 John Miller', name: 'John Miller', email: 'jm5998863@gmail.com',
    message: "Hi there,\n\nI recently took a look at your website and noticed some areas where it could be performing better in Google search results. If you're interested, I’d be happy to share a quick audit along with suggestions for improvement.\n\nIt’s a quick overview — no obligations, just actionable insight.\n\nLet me know if you'd like me to send it over" },
  { label: 'Sep 21 Ava Reynolds', name: 'Ava Reynolds', email: 'avareynolds.digital@gmail.com',
    message: 'Hi,\n\nI came across your website and spotted a few things that could be worth looking into.\n\nI put together a few quick notes with some practical suggestions.\n\nWould you like me to send them over?' },
  { label: 'Sep 27 Ella Victoria', name: 'Ella Victoria', email: 'ellavic251@gmail.com',
    message: 'Really impressed with your site design! \n But it’s not showing on page one of Google. \n I can help. I’ll happily send: \n • My SEO offer \n • Pricing details \n • Success stories' },
  { label: 'Oct 16 Amelia Rose', name: 'Amelia  Rose', email: 'amingmboni@gmail.com',
    message: 'Hi,\nI checked your website and saw a few ranking issues worth fixing.\nI can share a short SEO audit explaining them.\nReply me to get it.' },
  { label: 'Nov 9 Smith Tomson', name: 'Smith Tomson', email: 'smithtomson088@gmail.com',
    message: 'Hi, I checked your website and saw a few ranking issues worth fixing. I can share a short SEO audit explaining them. Reply me to get it.' },
  // The one that got through the old gate: "send it over", not "send them over".
  { label: 'Nov 10 Charles Smith (0ca2e3b9)', name: 'Charles Smith', email: 'johnsonemily7548@gmail.com',
    message: 'Noticed a few easy wins on your site that could bring in more organic traffic. No pitches—just a helpful breakdown if you’re curious.\n\nWant me to send it over?' },
  { label: 'Dec 4 John Miller', name: 'John Miller', email: 'liamwilliams6019@gmail.com',
    message: "Hi,\nI took a look at your website and noticed it's missing from the first page of Google for your main services.\nI found a couple of areas that may be affecting its performance.\nWould you like me to send over a brief audit report?\nThanks" },
];

// Real enquiries, plus realistic ones including the wording that tripped the old gate.
const CUSTOMERS: Array<{ label: string; name: string; email: string; vessel?: string; message: string }> = [
  { label: 'Dec 1 Kara Harris (e01c317f)', name: 'Kara Harris', email: 'kharris@tennesseevalleytowing.com', vessel: 'James Transportation',
    message: "Who would our accounting group need to speak with to set up an account with you all? We have had a couple of our boats request groceries from you, but we don't have anything set up yet. Also....do you charge a delivery fee or upcharge grocery prices? Do you offer cash advances? Thank you in advance for your assistance!" },
  { label: 'came across + deliver', name: 'Pat', email: 'pat@example.com',
    message: 'I came across your website — do you deliver to boats tied up at the Alton lock? Would you like me to send our schedule?' },
  { label: 'came across, towboat', name: 'Cap', email: 'cap@example.com',
    message: 'I came across your site. We run a towboat out of Cairo and need a crew change Thursday. Can you send it over today?' },
  { label: 'came across, no boat words', name: 'Dana', email: 'dana@example.com', vessel: 'M/V Dana Rose',
    message: 'I came across your website and noticed you do deliveries. Please send over your rates.' },
  { label: 'send it over order form', name: 'Cook', email: 'cook@example.com', vessel: 'M/V Example',
    message: "We'll be through Grafton around 0600 Thursday upbound. Need groceries for 9 crew, can you send the order form over?" },
  { label: 'order page broken', name: 'Jen K', email: 'jen.k@example.com',
    message: "Your website order page wouldn't load on my phone. Can someone call me back about a delivery?" },
  { label: 'vessel line', name: 'Lee', email: 'lee@example.com',
    message: 'We have a new vessel joining our fleet next month and want to get set up for provisions.' },
  { label: 'barge fleeting', name: 'Sam', email: 'sam@example.com',
    message: 'Do you handle barge fleeting or only groceries?' },
  { label: 'deliveries by phone', name: 'Rob', email: 'rob@example.com',
    message: 'Looking at your website. What are your delivery hours? Call me at 618 555 0100.' },
  { label: 'order status', name: 'Ann', email: 'ann@example.com',
    message: 'I placed an order yesterday for the Miss Ann and have not seen a confirmation email.' },
  { label: 'delivery to dock, ranking-free', name: 'Tim', email: 'tim@example.com',
    message: 'Can groceries be delivered to the dock at mile marker 218?' },
];

test('every real pitch is parked', () => {
  for (const s of REAL_SPAM) {
    assert.equal(isSalesPitchTemplate(s.message, s.name, s.email), true, `should park: ${s.label}`);
  }
});

test('Nov 9/10 Charles Smith SEO pitch ("easy wins", "send it over") is parked', () => {
  const s = REAL_SPAM.find(r => r.label.startsWith('Nov 10'))!;
  assert.equal(isSalesPitchTemplate(s.message, s.name, s.email), true);
});

test('real customer enquiries are never parked', () => {
  for (const c of CUSTOMERS) {
    assert.equal(isSalesPitchTemplate(c.message, c.name, c.email, c.vessel || ''), false, `should pass: ${c.label}`);
  }
});

test('Kara Harris (Dec 1) is a real account enquiry and passes', () => {
  const k = CUSTOMERS[0];
  assert.equal(isSalesPitchTemplate(k.message, k.name, k.email, k.vessel), false);
  assert.equal(isSpamRow({ name: k.name, email: k.email, vessel: k.vessel, message: k.message, email_error: null }), false);
});

test('"I came across your" no longer blocks before the boat words are checked', () => {
  assert.equal(
    isSalesPitchTemplate('I came across your website. Do you supply groceries to towboats?', 'Chris', 'chris@example.com'),
    false,
  );
});

test('"in order to" is not treated as a customer order', () => {
  assert.equal(
    isSalesPitchTemplate('I came across your website and noticed a few easy wins. In order to share them, can I send it over?', 'X', 'x@example.com'),
    true,
  );
});

test('a pitch that drops a boat word is still parked when it is clearly SEO', () => {
  assert.equal(
    isSalesPitchTemplate('Your towboat website is not on the first page of Google. I can send a free SEO audit.', 'X', 'x@example.com'),
    true,
  );
});

test('a bare pitch email address with no customer words is parked', () => {
  assert.equal(isSalesPitchTemplate('Hello, are you open to a chat?', 'Al', 'al.digital@gmail.com'), true);
});

test('one soft phrase alone does not park', () => {
  assert.equal(isSalesPitchTemplate('I came across your website. How do I reach someone?', 'Al', 'al@example.com'), false);
});

test('isSpamRow: parked rows and old pitches that predate the gate both count as spam', () => {
  assert.equal(isSpamRow({ name: 'A', email: 'a@x.com', message: 'hello', email_error: PARKED_NOTE }), true);
  const s = REAL_SPAM[0];
  assert.equal(isSpamRow({ name: s.name, email: s.email, message: s.message, email_error: null }), true);
  assert.equal(isSpamRow({ name: 'Cook', email: 'c@x.com', message: 'Need groceries for the crew', email_error: 'Resend down' }), false);
});
