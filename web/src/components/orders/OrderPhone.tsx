import { phoneText } from '@/lib/phone';
import type { Lang } from '@/lib/i18n';
import { Icon } from '../Icon';

const TITLE: Record<Lang, string> = { hy: 'Պատվերում նշված է այլ հեռախոս, քան ձեր հաշվում', ru: 'В заказе указан другой телефон, чем в вашем аккаунте', en: 'The order has another phone than your account' };
/** The phone of an order that was placed with another number than the account's (tracking page list, account orders). */
export function OrderPhone({ lang, phone }: { lang: Lang; phone?: string | null }) {
  return phone ? <span className="tr-tel" title={TITLE[lang]}><Icon name="call" />{phoneText(phone)}</span> : null;
}
