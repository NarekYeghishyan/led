import { MigrationInterface, QueryRunner } from 'typeorm';

/** our category path → category of OnlineAjurd; a subcategory without its own line follows its parent */
const CATEGORIES: Record<string, string> = {
  computers: 'computers',
  laptops: 'laptops', 'laptops/bags': 'laptop-cases', 'laptops/stands-and-coolers': 'computer-stands', 'laptops/chargers': 'power-adapters',
  'laptops/power-adapters': 'power-adapters', 'laptops/batteries': 'computer-batteries',
  components: 'computer-parts-other', 'components/processors': 'processors', 'components/motherboards': 'motherboards', 'components/cooling': 'cooling-systems',
  'components/memory-modules': 'ram', 'components/ssd-drives': 'hard-drives', 'components/ssd-drives/ssd-accessories': 'computer-parts-other',
  'components/hard-drives': 'hard-drives', 'components/hard-drives/external-enclosure': 'computer-accessories-other', 'components/graphics-cards': 'video-cards',
  'components/power-supplies': 'power-supplies', 'components/cases': 'computer-cases', 'components/cases/case-accessories': 'computer-parts-other',
  peripherals: 'peripherals-other', 'peripherals/monitors': 'monitors', 'peripherals/tvs': 'tvs', 'peripherals/projectors-and-screens': 'projectors',
  'peripherals/printers-and-scanners': 'printers', 'peripherals/ups-and-power': 'ups', 'peripherals/office-furniture': 'office-chairs',
  'peripherals/tablets': 'tablets', 'peripherals/tablets/drawing-tablets': 'peripherals-other', 'peripherals/tablets/tablet-accessories': 'computer-accessories-other',
  'peripherals/smartphones': 'phone-accessories-other', 'peripherals/smartphones/phones': 'smartphones', 'peripherals/smartphones/smartphones': 'smartphones',
  'peripherals/gadgets': 'smart-watches', 'peripherals/gadgets/fitness-bands': 'fitness-bands', 'peripherals/gadgets/gadget-accessories': 'smartwatch-accessories',
  accessories: 'computer-accessories-other', 'accessories/keyboards': 'keyboards', 'accessories/mice': 'computer-mice', 'accessories/mice/mouse-pads': 'mouse-pads',
  'accessories/speakers': 'computer-speakers', 'accessories/headphones-and-mics': 'headphones-wired', 'accessories/headphones-and-mics/microphones': 'audio-accessories',
  'accessories/controllers': 'gamepads', 'accessories/controllers/presenters': 'peripherals-other', 'accessories/webcams': 'webcams',
  'accessories/memory-cards-and-usb-drives': 'flash-drives', 'accessories/memory-cards-and-usb-drives/sd-mini-sd-micro-sd-cards': 'memory-cards',
  'accessories/cables-and-adapters': 'cables-adapters', 'accessories/miscellaneous/cleaning-supplies': 'cleaning-liquids',
  'network-equipment': 'network-devices', 'network-equipment/utp-ftp-network-cables': 'cables-adapters', 'network-equipment/network-equipment/utp-ftp-network-cables': 'cables-adapters',
};

/**
 * Products on the marketplace OnlineAjurd (onlineajurd.ts).
 * oa_items = one row per product that was ever sent: lot_id = its item there, gen = which attempt (a withdrawn item can't come back, a new one is made),
 * step = draft (not published yet) | live, status = as over there, sent = marks of what we last sent, seen = of how they saved it (a later difference
 * means somebody changed it there), photos = [{src, id}], pending = photos being uploaded, hold + error = why we don't touch it now, gone_since = not
 * for sale here any more since.
 * oa_codes = pickup codes of buyers, without any data of the buyer; base_qty = pieces in Access when the code was first seen.
 */
export class OnlineAjurd1767400000000 implements MigrationInterface {
  name = 'OnlineAjurd1767400000000';
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE oa_items (product_id integer PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE, lot_id integer UNIQUE, gen integer NOT NULL DEFAULT 1,
      step text NOT NULL DEFAULT 'draft', status text, url text, stock integer, sent jsonb NOT NULL DEFAULT '{}', seen jsonb NOT NULL DEFAULT '{}',
      photos jsonb NOT NULL DEFAULT '[]', there integer[] NOT NULL DEFAULT '{}', pending text[] NOT NULL DEFAULT '{}', bad_photos text[] NOT NULL DEFAULT '{}',
      hold text, error jsonb, gone_since timestamptz,
      checked_at timestamptz, sent_at timestamptz, created_at timestamptz NOT NULL DEFAULT now())`);
    await q.query(`CREATE TABLE oa_codes (code text PRIMARY KEY, product_id integer REFERENCES products(id) ON DELETE SET NULL, lot_id integer, title text NOT NULL, status text NOT NULL,
      amount integer, reserved boolean NOT NULL DEFAULT false, valid_until timestamptz, created_at timestamptz NOT NULL, closed_at timestamptz, base_qty integer, told boolean NOT NULL DEFAULT false)`);
    await q.query(`CREATE INDEX oa_codes_product ON oa_codes (product_id)`);
    // category over there; null = as the parent, '-' = products of this category are not sent
    await q.query(`ALTER TABLE site_categories ADD COLUMN oa_slug text`);
    await q.query(`WITH RECURSIVE t AS (SELECT id, slug AS path FROM site_categories WHERE parent_id IS NULL
        UNION ALL SELECT c.id, t.path || '/' || c.slug FROM site_categories c JOIN t ON c.parent_id = t.id)
      UPDATE site_categories c SET oa_slug = m.oa FROM t JOIN unnest($1::text[], $2::text[]) AS m(path, oa) ON m.path = t.path WHERE c.id = t.id`,
      [Object.keys(CATEGORIES), Object.values(CATEGORIES)]);
  }
  async down(q: QueryRunner) {
    await q.query(`ALTER TABLE site_categories DROP COLUMN oa_slug`);
    await q.query(`DROP TABLE oa_codes`);
    await q.query(`DROP TABLE oa_items`);
  }
}
