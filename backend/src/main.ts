import { AdminAlertsController, AdminAlertsService } from './admin-alerts';
import 'reflect-metadata';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminController } from './admin';
import { ApiKeyGuard, AuthController, AuthService, JwtGuard } from './auth';
import { AdminUser, ENTITIES } from './entities';
import { Init1763380000000 } from './migrations/1763380000000-init';
import { ChangeLog1763900000000 } from './migrations/1763900000000-change-log';
import { Mirror1764000000000 } from './migrations/1764000000000-mirror';
import { SyncController, SyncService } from './sync';
import { ImportController } from './import';
import { CustomersController } from './customers';
import { MEDIA_DIR, MEDIA_URL, PhotosController } from './photos';
import { CustomerGuard, ShopController } from './shop';
import { Customers1764100000000 } from './migrations/1764100000000-customers';
import { ShopAccounts1764200000000 } from './migrations/1764200000000-shop-accounts';
import { SiteCategories1764300000000 } from './migrations/1764300000000-site-categories';
import { SiteIcons1764400000000 } from './migrations/1764400000000-site-icons';
import { SiteIconsController } from './site-icons';
import { SiteCategoriesController, SiteCategoriesPublicController } from './site-categories';
import { ProductSiteCategories1764500000000 } from './migrations/1764500000000-product-site-categories';
import { ProductCategoriesController, ProductCategoriesService } from './product-categories';
import { PhotoJobs1764600000000 } from './migrations/1764600000000-photo-jobs';
import { UrlRedirects1764700000000 } from './migrations/1764700000000-url-redirects';
import { Wishlist1764800000000 } from './migrations/1764800000000-wishlist';
import { ProductWeb1764900000000 } from './migrations/1764900000000-product-web';
import { ProductWebController } from './product-web';
import { CategoryFilters1765100000000 } from './migrations/1765100000000-category-filters';
import { SiteOrders1765200000000 } from './migrations/1765200000000-site-orders';
import { OrdersAdminController, OrdersPublicController } from './orders';
import { SiteBlocks1765000000000 } from './migrations/1765000000000-site-blocks';
import { SiteBlocksController, SiteBlocksPublicController } from './site-blocks';
import { HomeBuildsController } from './site-builds';
import { PhotoBatchController, PhotoBatchService } from './photo-batch';
import { StorefrontController } from './storefront';
import { StaffTelegram1765300000000 } from './migrations/1765300000000-staff-telegram';
import { StaffController } from './staff';
import { TelegramController, TelegramService } from './telegram';
import { Payments1765400000000 } from './migrations/1765400000000-payments';
import { PaymentService, PaymentsAdminController, PaymentsPublicController } from './payments';
import { SpecReportController } from './spec-report';
import { SpecConfigController } from './spec-config';
import { AiTextsController } from './ai-texts';
import { LogCleanupService } from './log-cleanup';
import { LoginLogController } from './login-log';
import { DashboardController } from './dashboard';
import { LoginLog1766000000000 } from './migrations/1766000000000-login-log';
import { SeoTextsService } from './seo-texts';
import { NamesEnService } from './names-en';
import { NamesEn1766100000000 } from './migrations/1766100000000-names-en';
import { OrderWarranty1766200000000 } from './migrations/1766200000000-order-warranty';
import { Deals1766300000000 } from './migrations/1766300000000-deals';
import { DealsMany1766400000000 } from './migrations/1766400000000-deals-many';
import { OrderLink1766500000000 } from './migrations/1766500000000-order-link';
import { PhoneUnique1766600000000 } from './migrations/1766600000000-phone-unique';
import { Held1766700000000 } from './migrations/1766700000000-held';
import { Idram1766800000000 } from './migrations/1766800000000-idram';
import { DealerOk1766900000000 } from './migrations/1766900000000-dealer-ok';
import { OrgOk1767000000000 } from './migrations/1767000000000-org-ok';
import { DealController } from './deal-admin';
import { OrderWarrantyService } from './warranty';
import { Discounts1765500000000 } from './migrations/1765500000000-discounts';
import { Promos1765600000000 } from './migrations/1765600000000-promos';
import { Warranty1765700000000 } from './migrations/1765700000000-warranty';
import { ProductCompat1765800000000 } from './migrations/1765800000000-product-compat';
import { CompatAiController, CompatAiService } from './compat-ai';
import { DiscountsController, DiscountsService } from './discounts';
import { Loyalty1765900000000 } from './migrations/1765900000000-loyalty';
import { LoyaltyAdminController, LoyaltyPublicController, LoyaltyService } from './loyalty';

for (const name of ['DATABASE_URL', 'JWT_SECRET', 'SYNC_API_KEY']) {
  if (!process.env[name]) throw new Error(`Missing env ${name}`);
}

@Controller('health')
class HealthController {
  @Get() health() { return { ok: true }; }
}

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
      migrations: [Init1763380000000, ChangeLog1763900000000, Mirror1764000000000, Customers1764100000000, ShopAccounts1764200000000, SiteCategories1764300000000, SiteIcons1764400000000, ProductSiteCategories1764500000000, PhotoJobs1764600000000, UrlRedirects1764700000000, Wishlist1764800000000, ProductWeb1764900000000, SiteBlocks1765000000000, CategoryFilters1765100000000, SiteOrders1765200000000, StaffTelegram1765300000000, Payments1765400000000, Discounts1765500000000, Promos1765600000000, Warranty1765700000000, ProductCompat1765800000000, Loyalty1765900000000, LoginLog1766000000000, NamesEn1766100000000, OrderWarranty1766200000000, Deals1766300000000, DealsMany1766400000000, OrderLink1766500000000, PhoneUnique1766600000000, Held1766700000000, Idram1766800000000, DealerOk1766900000000, OrgOk1767000000000],
      migrationsRun: true,
      synchronize: false,
    }),
    TypeOrmModule.forFeature([AdminUser]),
    JwtModule.register({ secret: process.env.JWT_SECRET, signOptions: { expiresIn: '12h' } }),
  ],
  controllers: [HealthController, AuthController, SyncController, AdminController, ImportController, CustomersController, ShopController, PhotosController, SiteCategoriesController, SiteCategoriesPublicController, SiteIconsController, ProductCategoriesController, PhotoBatchController, StorefrontController, ProductWebController, SiteBlocksController, SiteBlocksPublicController, HomeBuildsController, OrdersPublicController, OrdersAdminController, StaffController, TelegramController, PaymentsPublicController, PaymentsAdminController, SpecReportController, SpecConfigController, AiTextsController, DiscountsController, CompatAiController, LoyaltyPublicController, LoyaltyAdminController, LoginLogController, DashboardController, AdminAlertsController, DealController],
  providers: [OrderWarrantyService, AuthService, SyncService, ApiKeyGuard, JwtGuard, CustomerGuard, ProductCategoriesService, PhotoBatchService, StorefrontController, TelegramService, PaymentService, LogCleanupService, DiscountsService, SeoTextsService, NamesEnService, CompatAiService, LoyaltyService, AdminAlertsService],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.useBodyParser('json', { limit: '20mb' });
  app.useBodyParser('urlencoded', { extended: false, limit: '200kb' }); // card payment results posted by the bank's gateway (payments.ts)
  app.set('trust proxy', 1); // host nginx is the only client (port bound to 127.0.0.1)
  app.setGlobalPrefix('api');
  // product photos saved by the admin (photos.ts); public, file names are content hashes
  app.useStaticAssets(MEDIA_DIR, {
    prefix: MEDIA_URL, maxAge: '30d', immutable: true, index: false, dotfiles: 'deny', fallthrough: false,
    setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
  });
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT) || 3000);
}
bootstrap();
