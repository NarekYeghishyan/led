import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Store workers + Telegram order alerts.
 *  - admin_users: name, active, token_version (bumped on password / role / disable → old logins stop at once), last_login_at.
 *    Roles: 'admin' = super admin (everything), 'orders' = store worker (only /api/admin/orders, site orders).
 *  - app_settings: private server settings edited in the admin (key 'telegram' = bot token + chats). Never public.
 *  - order_telegram: which Telegram message shows which order, so a status change edits that message.
 */
export class StaffTelegram1765300000000 implements MigrationInterface {
  name = 'StaffTelegram1765300000000';

  async up(q: QueryRunner) {
    await q.query(`
      ALTER TABLE admin_users
        ADD COLUMN name text,
        ADD COLUMN active boolean NOT NULL DEFAULT true,
        ADD COLUMN token_version int NOT NULL DEFAULT 0,
        ADD COLUMN last_login_at timestamptz;
      UPDATE admin_users SET role = 'admin' WHERE role <> 'admin';
      CREATE TABLE app_settings (
        key text PRIMARY KEY,
        data jsonb NOT NULL DEFAULT '{}',
        updated_at timestamptz NOT NULL DEFAULT now(),
        updated_by text
      );
      CREATE TABLE order_telegram (
        order_id int NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
        chat_id text NOT NULL,
        message_id bigint NOT NULL,
        PRIMARY KEY (order_id, chat_id)
      );
    `);
  }

  async down(q: QueryRunner) {
    await q.query(`
      DROP TABLE order_telegram;
      DROP TABLE app_settings;
      ALTER TABLE admin_users DROP COLUMN name, DROP COLUMN active, DROP COLUMN token_version, DROP COLUMN last_login_at;
    `);
  }
}
