import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Online card payment through the bank's e-Commerce Gateway (payments.ts). One order can have several payment attempts
 * (a declined card, then another try): each is a row in order_payments with its own gateway ORDER number. Everything the
 * gateway sent or answered is kept in order_payment_events (card numbers only masked) — the record for disputes with the bank.
 * customer_orders.pay_status = summary for lists: pending | authorized | paid | failed | reversed (null = not an online order).
 */
export class Payments1765400000000 implements MigrationInterface {
  name = 'Payments1765400000000';

  async up(q: QueryRunner) {
    await q.query(`
      ALTER TABLE customer_orders ADD COLUMN pay_status text;
      CREATE TABLE order_payments (
        id serial PRIMARY KEY,
        order_id int NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
        gw_order text NOT NULL UNIQUE,                 -- ORDER sent to the gateway: order number digits + 2-digit attempt
        trtype text NOT NULL,                          -- 0 = authorization (block, then complete) | 1 = purchase
        amount numeric(14,2) NOT NULL,
        currency text NOT NULL,
        status text NOT NULL DEFAULT 'started',        -- started | authorized | paid | declined | error | reversed
        action text, rc text, approval text, rrn text, int_ref text,
        card text,                                     -- masked card number, when the gateway sends one
        auth_amount numeric(14,2),
        lang text,
        error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX order_payments_order_idx ON order_payments (order_id);
      CREATE TABLE order_payment_events (
        id serial PRIMARY KEY,
        payment_id int REFERENCES order_payments(id) ON DELETE CASCADE,
        at timestamptz NOT NULL DEFAULT now(),
        kind text NOT NULL,                            -- start | back | notify | complete | reverse
        ok boolean,
        mac text,                                      -- ok | bad | none (signature of what the gateway sent)
        data jsonb,
        by text
      );
      CREATE INDEX order_payment_events_payment_idx ON order_payment_events (payment_id, at);
    `);
  }

  async down(q: QueryRunner) {
    await q.query(`
      DROP TABLE order_payment_events;
      DROP TABLE order_payments;
      ALTER TABLE customer_orders DROP COLUMN pay_status;
    `);
  }
}
