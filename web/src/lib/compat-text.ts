/**
 * Texts of the configurator's remarks (lib/compat.ts Issue.key) in HY / RU / EN; the details (arg) follow in brackets.
 * Plain module: used by the configurator page and the admin's build check (route /build-check).
 */
export const ISSUE_TEXT: Record<string, [string, string, string]> = {
  // conflicts and warnings; the details (arg) follow in brackets
  sock: ['Պրոցեսորի սոկետը չի համընկնում մայրական սալիկի հետ', 'Сокет процессора не совпадает с материнской платой', 'CPU socket does not match the motherboard'],
  gen: ['Մայրական սալիկը չի աջակցում այս սերնդի պրոցեսորին', 'Плата не поддерживает это поколение процессоров', 'The board does not support this CPU generation'],
  cform: ['Մայրական սալիկը չի տեղավորվի կորպուսում', 'Материнская плата не поместится в корпус', 'The motherboard does not fit the case'],
  clen: ['Վիդեոքարտը երկար է այս կորպուսի համար, մմ', 'Видеокарта длиннее, чем позволяет корпус, мм', 'The graphics card is too long for the case, mm'],
  chigh: ['Հովացուցիչը բարձր է այս կորպուսի համար, մմ', 'Кулер выше, чем позволяет корпус, мм', 'The cooler is too high for the case, mm'],
  crad: ['Հեղուկային հովացման ռադիատորը չի տեղավորվի կորպուսում, մմ', 'Радиатор СЖО не поместится в корпус, мм', 'The radiator does not fit the case, mm'],
  maxram: ['Հիշողությունն ավելին է, քան աջակցում է սալիկը, ԳԲ', 'Памяти больше, чем поддерживает плата, ГБ', 'More memory than the board supports, GB'],
  ramw: ['Հիշողության տեսակը չի համապատասխանում մայրական սալիկին', 'Тип памяти не подходит к материнской плате', 'Memory type does not fit the motherboard'],
  ramc: ['Պրոցեսորը չի աշխատում այս տեսակի հիշողության հետ', 'Процессор не работает с этим типом памяти', 'The CPU does not work with this memory type'],
  coolw: ['Հովացուցիչը չի համապատասխանում սոկետին', 'Кулер не подходит к сокету', 'The cooler does not fit the socket'],
  heat: ['Հովացուցիչը թույլ է այս պրոցեսորի համար, Վտ', 'Кулер слабый для этого процессора, Вт', 'The cooler is too weak for this CPU, W'],
  slots: ['Հիշողության մոդուլներն ավելի շատ են, քան սալիկի սլոտները', 'Модулей памяти больше, чем слотов на плате', 'More memory modules than slots on the board'],
  m2: ['M.2 կրիչներն ավելի շատ են, քան սալիկի սլոտները', 'Накопителей M.2 больше, чем слотов на плате', 'More M.2 drives than slots on the board'],
  nogpu: ['Պրոցեսորը չունի ներկառուցված գրաֆիկա․ անհրաժեշտ է վիդեոքարտ', 'У процессора нет встроенной графики — нужна видеокарта', 'The CPU has no integrated graphics: a graphics card is needed'],
  nocool: ['Պրոցեսորը վաճառվում է առանց հովացուցչի (TRAY)․ ընտրեք հովացուցիչ', 'Процессор продаётся без кулера (TRAY) — выберите кулер', 'The CPU comes without a cooler (TRAY): choose one'],
  port: ['Մոնիտորը և համակարգիչը չունեն ընդհանուր միակցիչ, անհրաժեշտ է ադապտեր', 'У монитора и компьютера нет общего разъёма, нужен переходник', 'The monitor and the PC share no connector, an adapter is needed'],
  psuw: ['Սնուցման բլոկի հզորությունը կարող է չբավարարել․ խորհուրդ է տրվում առնվազն, Վտ', 'Мощности блока питания может не хватить, рекомендуется от, Вт', 'The PSU may be too weak, recommended at least, W'],
  // not enough data
  a_sock: ['Սոկետի համատեղելիությունը կճշտի մենեջերը', 'Совместимость по сокету уточнит менеджер', 'The manager will confirm the socket'],
  a_gen: ['Պրոցեսորի աջակցությունը սալիկի կողմից կճշտի մենեջերը', 'Поддержку процессора платой уточнит менеджер', 'The manager will confirm the board supports this CPU'],
  a_bios: ['Հնարավոր է՝ պահանջվի BIOS-ի թարմացում, կճշտի մենեջերը', 'Может понадобиться обновление BIOS, уточнит менеджер', 'A BIOS update may be needed, the manager will confirm'],
  a_maxram: ['Սալիկի հիշողության առավելագույն ծավալը կճշտի մենեջերը, ԳԲ', 'Поддержку такого объёма памяти уточнит менеджер, ГБ', 'The manager will confirm the board takes this much memory, GB'],
  a_size: ['Չափսերի համապատասխանությունը կորպուսին կճշտի մենեջերը', 'Поместятся ли детали в корпус, уточнит менеджер', 'The manager will confirm the parts fit the case'],
  a_ram: ['Հիշողության համատեղելիությունը կճշտի մենեջերը', 'Совместимость памяти уточнит менеджер', 'The manager will confirm the memory'],
  a_cool: ['Հովացուցչի ամրակը այս սոկետի համար կճշտի մենեջերը', 'Крепление кулера под сокет уточнит менеджер', 'The manager will confirm the cooler mount for the socket'],
  a_heat: ['Հովացուցչի հզորությունը նշված չէ, կճշտի մենեջերը․ պրոցեսորի TDP, Վտ', 'Мощность кулера не указана, уточнит менеджер. TDP процессора, Вт', 'Cooler power is not stated, the manager will confirm. CPU TDP, W'],
  miss: ['Ընտրեք բոլոր պարտադիր (*) բաղադրիչները՝', 'Выберите все обязательные (*) компоненты:', 'Choose all required (*) parts:'],
  ovr: ['Տեսել եմ դիտողությունները և ուզում եմ պատվիրել այսպես․ մենեջերը կզանգի ճշտելու', 'Я видел замечания и хочу заказать так — менеджер перезвонит для уточнения', 'I have seen the warnings and want to order as is: the manager will call to confirm'],
  a_slots: ['Հիշողության սլոտների քանակը կճշտի մենեջերը', 'Число слотов памяти уточнит менеджер', 'The manager will confirm the number of memory slots'],
  a_m2: ['Սալիկի վրա M.2 սլոտի առկայությունը կճշտի մենեջերը', 'Наличие слота M.2 на плате уточнит менеджер', 'The manager will confirm the M.2 slot on the board'],
  a_gpu: ['Պրոցեսորում գրաֆիկայի առկայությունը կճշտի մենեջերը', 'Есть ли у процессора графика, уточнит менеджер', 'The manager will confirm if the CPU has graphics'],
  a_port: ['Մոնիտորի միակցիչները կճշտի մենեջերը', 'Разъёмы монитора уточнит менеджер', 'The manager will confirm the monitor connectors'],
  a_psu: ['Սնուցման բլոկի հզորությունը կճշտի մենեջերը․ անհրաժեշտ է, Վտ', 'Мощность блока питания уточнит менеджер. Нужно, Вт', 'The manager will confirm the PSU power. Needed, W'],
};
