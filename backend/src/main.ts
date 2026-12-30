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
import { MIGRATIONS } from './migrations';
import { SyncController, SyncService } from './sync';
import { ImportController } from './import';
import { CustomersController } from './customers';
import { MEDIA_DIR, MEDIA_URL, PhotosController } from './photos';
import { CustomerGuard, ShopController } from './shop';
import { SiteIconsController } from './site-icons';
import { SiteCategoriesController, SiteCategoriesPublicController } from './site-categories';
import { ProductCategoriesController, ProductCategoriesService } from './product-categories';
import { ProductWebController } from './product-web';
import { OrdersAdminController, OrdersPublicController } from './orders';
import { SiteBlocksController, SiteBlocksPublicController } from './site-blocks';
import { HomeBuildsController } from './site-builds';
import { PhotoBatchController, PhotoBatchService } from './photo-batch';
import { StorefrontController } from './storefront';
import { StaffController } from './staff';
import { TelegramController, TelegramService } from './telegram';
import { PaymentService, PaymentsAdminController, PaymentsPublicController } from './payments';
import { SpecReportController } from './spec-report';
import { SpecConfigController } from './spec-config';
import { AiTextsController } from './ai-texts';
import { LogCleanupService } from './log-cleanup';
import { LoginLogController } from './login-log';
import { DashboardController } from './dashboard';
import { SeoTextsService } from './seo-texts';
import { NamesEnService } from './names-en';
import { DealController } from './deal-admin';
import { OrderWarrantyService } from './warranty';
import { CompatAiController, CompatAiService } from './compat-ai';
import { DiscountsController, DiscountsService } from './discounts';
import { BackupFileController, BackupsController, BackupService } from './backup';
import { PartnerApiService, PartnersController } from './partner-api';
import { OnlineAjurdController, OnlineAjurdService } from './onlineajurd';
import { OaAuctionsController, OaAuctionsService } from './onlineajurd-auctions';
import { OaDeskController, OaDeskService } from './onlineajurd-desk';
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
      migrations: MIGRATIONS,
      migrationsRun: true,
      synchronize: false,
    }),
    TypeOrmModule.forFeature([AdminUser]),
    JwtModule.register({ secret: process.env.JWT_SECRET, signOptions: { expiresIn: '12h' } }),
  ],
  controllers: [PartnersController, OnlineAjurdController, HealthController, AuthController, SyncController, AdminController, ImportController, CustomersController, ShopController, PhotosController, SiteCategoriesController, SiteCategoriesPublicController, SiteIconsController, ProductCategoriesController, PhotoBatchController, StorefrontController, ProductWebController, SiteBlocksController, SiteBlocksPublicController, HomeBuildsController, OrdersPublicController, OrdersAdminController, StaffController, TelegramController, PaymentsPublicController, PaymentsAdminController, SpecReportController, SpecConfigController, AiTextsController, DiscountsController, CompatAiController, LoyaltyPublicController, LoyaltyAdminController, LoginLogController, DashboardController, AdminAlertsController, DealController, BackupsController, BackupFileController, OaAuctionsController, OaDeskController],
  providers: [PartnerApiService, OnlineAjurdService, OrderWarrantyService, AuthService, SyncService, ApiKeyGuard, JwtGuard, CustomerGuard, ProductCategoriesService, PhotoBatchService, StorefrontController, TelegramService, PaymentService, LogCleanupService, DiscountsService, SeoTextsService, NamesEnService, CompatAiService, LoyaltyService, AdminAlertsService, BackupService, OaAuctionsService, OaDeskService],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  app.use(app.get(PartnerApiService).middleware); // api.led.am and /api/partner: the old site's API for partner sites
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
