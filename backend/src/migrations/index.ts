/** All database migrations, oldest first. main.ts runs them at start; backup-db.ts runs them on an old copy before it is compared with the site. */
import { Init1763380000000 } from './1763380000000-init';
import { ChangeLog1763900000000 } from './1763900000000-change-log';
import { Mirror1764000000000 } from './1764000000000-mirror';
import { Customers1764100000000 } from './1764100000000-customers';
import { ShopAccounts1764200000000 } from './1764200000000-shop-accounts';
import { SiteCategories1764300000000 } from './1764300000000-site-categories';
import { SiteIcons1764400000000 } from './1764400000000-site-icons';
import { ProductSiteCategories1764500000000 } from './1764500000000-product-site-categories';
import { PhotoJobs1764600000000 } from './1764600000000-photo-jobs';
import { UrlRedirects1764700000000 } from './1764700000000-url-redirects';
import { Wishlist1764800000000 } from './1764800000000-wishlist';
import { ProductWeb1764900000000 } from './1764900000000-product-web';
import { SiteBlocks1765000000000 } from './1765000000000-site-blocks';
import { CategoryFilters1765100000000 } from './1765100000000-category-filters';
import { SiteOrders1765200000000 } from './1765200000000-site-orders';
import { StaffTelegram1765300000000 } from './1765300000000-staff-telegram';
import { Payments1765400000000 } from './1765400000000-payments';
import { Discounts1765500000000 } from './1765500000000-discounts';
import { Promos1765600000000 } from './1765600000000-promos';
import { Warranty1765700000000 } from './1765700000000-warranty';
import { ProductCompat1765800000000 } from './1765800000000-product-compat';
import { Loyalty1765900000000 } from './1765900000000-loyalty';
import { LoginLog1766000000000 } from './1766000000000-login-log';
import { NamesEn1766100000000 } from './1766100000000-names-en';
import { OrderWarranty1766200000000 } from './1766200000000-order-warranty';
import { Deals1766300000000 } from './1766300000000-deals';
import { DealsMany1766400000000 } from './1766400000000-deals-many';
import { OrderLink1766500000000 } from './1766500000000-order-link';
import { PhoneUnique1766600000000 } from './1766600000000-phone-unique';
import { Held1766700000000 } from './1766700000000-held';
import { Idram1766800000000 } from './1766800000000-idram';
import { DealerOk1766900000000 } from './1766900000000-dealer-ok';
import { OrgOk1767000000000 } from './1767000000000-org-ok';
import { InstallmentSpelling1767300000000 } from './1767300000000-installment-spelling';
import { OnlineAjurd1767400000000 } from './1767400000000-onlineajurd';
import { MiniPcTexts1767500000000 } from './1767500000000-mini-pc-texts';
import { OaAuctions1767600000000 } from './1767600000000-oa-auctions';
import { PartnerApi1767200000000 } from './1767200000000-partner-api';
import { MenuOffer1767100000000 } from './1767100000000-menu-offer';

export const MIGRATIONS = [
  Init1763380000000,
  ChangeLog1763900000000,
  Mirror1764000000000,
  Customers1764100000000,
  ShopAccounts1764200000000,
  SiteCategories1764300000000,
  SiteIcons1764400000000,
  ProductSiteCategories1764500000000,
  PhotoJobs1764600000000,
  UrlRedirects1764700000000,
  Wishlist1764800000000,
  ProductWeb1764900000000,
  SiteBlocks1765000000000,
  CategoryFilters1765100000000,
  SiteOrders1765200000000,
  StaffTelegram1765300000000,
  Payments1765400000000,
  Discounts1765500000000,
  Promos1765600000000,
  Warranty1765700000000,
  ProductCompat1765800000000,
  Loyalty1765900000000,
  LoginLog1766000000000,
  NamesEn1766100000000,
  OrderWarranty1766200000000,
  Deals1766300000000,
  DealsMany1766400000000,
  OrderLink1766500000000,
  PhoneUnique1766600000000,
  Held1766700000000,
  Idram1766800000000,
  DealerOk1766900000000,
  OrgOk1767000000000,
  MenuOffer1767100000000,
  PartnerApi1767200000000,
  InstallmentSpelling1767300000000,
  OnlineAjurd1767400000000,
  MiniPcTexts1767500000000,
  OaAuctions1767600000000,
];
