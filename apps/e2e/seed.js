// Runs inside the API container; everything here is made up.
const { PrismaClient } = require("@prisma/client");
const { hashSync } = require("bcryptjs");

const db = new PrismaClient();
const hours = (n) => new Date(Date.now() + n * 3_600_000);

async function main() {
  const user = await db.users.create({
    data: { name: "Test Owner", email: "owner@example.com", password: hashSync("correct-horse", 6), email_verified_at: new Date(), isSuperAdmin: true, show_welcome_screen: false },
  });
  const org = await db.organizations.create({ data: { name: "Test Studio" } });
  await db.user_organizations.create({ data: { user_id: user.id, organization_id: org.id, role: "SUPERADMIN" } });
  const card = (id, identifier, name) => db.integrations.create({ data: { id, identifier, name, username: name, organization_id: org.id, provider_identifier: id } });
  await card("ctestfacebook", "facebook", "Test Page");
  await card("ctestinstagram", "instagram", "test.studio");
  await card("ctestmessenger", "messenger", "Test Page");
  const post = (id, integration_id, state, at, content) => db.posts.create({ data: { id, organization_id: org.id, integration_id, state, content, published_at: at } });
  await post("ctestpost1", "ctestfacebook", "PUBLISHED", hours(-30), "A post that is already out");
  await post("ctestpost2", "ctestinstagram", "QUEUE", hours(20), "بوست مجدول لبكرة");
  await post("ctestpost3", "ctestinstagram", "DRAFT", hours(44), "A draft");
  await db.notifications.create({ data: { user_id: user.id, organization_id: org.id, content: "Your post was published." } });
  await db.conversations.create({
    data: {
      organization_id: org.id, integration_id: "ctestmessenger", channel: "messenger", contact_id: "1", contact_name: "Test Customer", unread_count: 1,
      last_message_at: hours(-1), last_message_preview: "Hello", window_expires_at: hours(20),
      messages: { create: { organization_id: org.id, direction: "in", body: "Hello, is this available?", status: "received", sent_at: hours(-1) } },
    },
  });
}

main().finally(() => db.$disconnect());
