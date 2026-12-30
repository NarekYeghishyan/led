/**
 * Product description + SEO title + SEO description in HY / RU / EN made from our own data, no AI (owner 2026-12-15).
 * Built from: product type (start of the Access name, dictionary TYPES below), brand + model (identify()), specs read
 * from the name (parseSpecs + admin corrections), Armenian type words from Access Марка2.
 * Rules: only facts we have (no prices — they change, no stock, no invented numbers); title ≤ 55 chars (the site adds
 * " — LED Computers"), meta 120–160 chars, model + product type + "Yerevan / Armenia" in title and meta (local search).
 * SeoTextsService fills only EMPTY fields (per kind and language) of products in stock, at start and every 30 min, so new
 * products get texts too; texts written by people or by AI are never overwritten. Logged as change_log 'product_web'.
 */
import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { identify } from './photos';
import { parseSpecs, SPECS } from './specs';
import { loadSpecEdits, specEditsOf } from './spec-edits';
import { revalidateSite } from './revalidate';

type L3 = [string, string, string]; // ru, hy, en
export type Lang = 'ru' | 'hy' | 'en';
const LI: Record<Lang, number> = { ru: 0, hy: 1, en: 2 };

/** Small boxes without a screen. The store calls them "Моноблок" too: "Моноблок ASUS NUC…", "Моноблок Gigabyte BRIX…". */
const MINI_PC = /^(?:мини[- ]?пк|неттоп)|^(?:моноблок|компьютер).*\b(?:nuc|brix|mini[- ]?pc)\b/i;
/** Only slots in the name ("2xSODIMM"), no size of memory or drive ("16GB"; "2.5GbLAN" is the network): sold without them. */
const NO_MEMORY = /^(?!.*\d\s?(?:GB|TB|ГБ|ТБ)(?![a-zа-яё])(?!\s?LAN)).*SO-?DIMM/i;

/** Product types: RU name start → [ru, hy, en] type words + a short "what it is for" sentence (true for any model of the type). */
const TYPES: { re: RegExp; t: L3; p: L3; bare?: L3 /* instead of p, see NO_MEMORY */ }[] = [
  { re: /^ноутбук/i, t: ['Ноутбук', 'Նոութբուք', 'Laptop'], p: [
    'Подходит для работы, учёбы и развлечений дома и в поездках.',
    'Հարմար է աշխատանքի, ուսման և ժամանցի համար՝ տանը և ճանապարհին։',
    'A good fit for work, study and entertainment at home and on the go.'] },
  { re: MINI_PC, t: ['Мини-ПК', 'Մինի համակարգիչ', 'Mini PC'], p: [
    'Компактный компьютер, который занимает мало места на столе. Монитор подключается отдельно.',
    'Կոմպակտ համակարգիչ, որը քիչ տեղ է զբաղեցնում սեղանին։ Մոնիտորը միացվում է առանձին։',
    'A compact computer that takes little desk space. The screen is connected separately.'], bare: [
    'Компактный компьютер без монитора. Оперативную память и накопитель нужно купить отдельно.',
    'Կոմպակտ համակարգիչ՝ առանց մոնիտորի։ Օպերատիվ հիշողությունը և կուտակիչը պետք է գնել առանձին։',
    'A compact computer without a screen. Memory and a drive must be bought separately.'] },
  { re: /^моноблок/i, t: ['Моноблок', 'Մոնոբլոկ', 'All-in-one PC'], p: [
    'Компьютер и монитор в одном корпусе: меньше проводов и места на столе.',
    'Համակարգիչն ու մոնիտորը մեկ իրանում են՝ ավելի քիչ լարեր և ազատ սեղան։',
    'Computer and screen in one body: fewer cables and more free desk space.'] },
  { re: /^компьютер/i, t: ['Компьютер', 'Համակարգիչ', 'Desktop PC'], p: [
    'Готовый системный блок, собранный и проверенный в LED Computers.',
    'Պատրաստի համակարգչային բլոկ՝ հավաքված և ստուգված LED Computers-ում։',
    'A ready-to-use desktop built and tested by LED Computers.'] },
  { re: /^монитор/i, t: ['Монитор', 'Մոնիտոր', 'Monitor'], p: [
    'Для работы, учёбы, фильмов и игр.',
    'Աշխատանքի, ուսման, ֆիլմերի և խաղերի համար։',
    'For work, study, movies and games.'] },
  { re: /^телевизор/i, t: ['Телевизор', 'Հեռուստացույց', 'TV'], p: [
    'Для фильмов, сериалов и игр дома.', 'Ֆիլմերի, սերիալների և խաղերի համար՝ տանը։', 'For movies, shows and games at home.'] },
  { re: /^проектор/i, t: ['Проектор', 'Պրոյեկտոր', 'Projector'], p: [
    'Для презентаций, учёбы и домашнего кино.', 'Ներկայացումների, ուսման և տնային կինոյի համար։', 'For presentations, classrooms and home cinema.'] },
  { re: /^экран для проектора/i, t: ['Экран для проектора', 'Պրոյեկտորի էկրան', 'Projector screen'], p: [
    'Ровная поверхность для чёткой картинки проектора.', 'Հարթ մակերես՝ պրոյեկտորի հստակ պատկերի համար։', 'A flat surface for a sharp projected picture.'] },
  { re: /^процессор/i, t: ['Процессор', 'Պրոցեսոր', 'Processor'], p: [
    'Сердце компьютера: от него зависит скорость работы программ и игр.',
    'Համակարգչի սիրտը․ դրանից է կախված ծրագրերի և խաղերի արագությունը։',
    'The heart of a PC: it sets how fast programs and games run.'] },
  { re: /^мат\.? ?плат|^материнск/i, t: ['Материнская плата', 'Մայրական սալիկ', 'Motherboard'], p: [
    'Основа сборки: объединяет процессор, память, накопители и видеокарту.',
    'Հավաքի հիմքը․ միացնում է պրոցեսորը, հիշողությունը, կուտակիչները և տեսաքարտը։',
    'The base of a build: it connects the CPU, memory, drives and graphics card.'] },
  { re: /^видеокарт/i, t: ['Видеокарта', 'Տեսաքարտ', 'Graphics card'], p: [
    'Отвечает за картинку в играх, монтаже видео и 3D-графике.',
    'Պատասխանատու է պատկերի համար խաղերում, տեսամոնտաժում և 3D գրաֆիկայում։',
    'Drives the picture in games, video editing and 3D work.'] },
  { re: /^модуль памяти.*sodimm/i, t: ['Оперативная память SODIMM', 'Օպերատիվ հիշողություն SODIMM', 'SODIMM laptop memory'], p: [
    'Модуль для ноутбуков и мини-ПК: больше памяти — быстрее работа с вкладками и программами.',
    'Մոդուլ նոութբուքերի և մինի-ՀՀ-ների համար․ ավելի շատ հիշողություն՝ ավելի արագ աշխատանք։',
    'For laptops and mini PCs: more memory means smoother multitasking.'] },
  { re: /^модуль памяти/i, t: ['Оперативная память', 'Օպերատիվ հիշողություն', 'Desktop memory'], p: [
    'Больше оперативной памяти — быстрее работа с программами, вкладками и играми.',
    'Ավելի շատ օպերատիվ հիշողություն՝ ավելի արագ աշխատանք ծրագրերի և խաղերի հետ։',
    'More RAM means smoother work with programs, browser tabs and games.'] },
  { re: /^накопитель ssd внешн/i, t: ['Внешний SSD', 'Արտաքին SSD կուտակիչ', 'External SSD'], p: [
    'Быстрое переносное хранилище для файлов, фото и резервных копий.',
    'Արագ շարժական պահոց ֆայլերի, լուսանկարների և պահուստային պատճենների համար։',
    'Fast portable storage for files, photos and backups.'] },
  { re: /^накопитель ssd/i, t: ['SSD накопитель', 'SSD կուտակիչ', 'SSD'], p: [
    'Быстрая загрузка системы и программ по сравнению с обычным жёстким диском.',
    'Համակարգի և ծրագրերի արագ բեռնում՝ համեմատած սովորական կոշտ սկավառակի հետ։',
    'Much faster system and app loading than a hard drive.'] },
  { re: /^жесткий диск внешний корпус|^жесткий диск внешн.*корпус/i, t: ['Внешний корпус для накопителя', 'Կուտակիչի արտաքին իրան', 'Drive enclosure'], p: [
    'Превращает SSD или жёсткий диск во внешний накопитель с подключением по USB.',
    'SSD-ն կամ կոշտ սկավառակը դարձնում է USB-ով միացվող արտաքին կուտակիչ։',
    'Turns an SSD or hard drive into an external USB drive.'] },
  { re: /^жесткий диск внешн/i, t: ['Внешний жёсткий диск', 'Արտաքին կոշտ սկավառակ', 'External hard drive'], p: [
    'Для резервных копий, архива фото и переноса больших файлов.',
    'Պահուստային պատճենների, լուսանկարների արխիվի և մեծ ֆայլերի տեղափոխման համար։',
    'For backups, photo archives and moving large files.'] },
  { re: /^жесткий диск/i, t: ['Жёсткий диск', 'Կոշտ սկավառակ', 'Hard drive'], p: [
    'Большой объём для хранения файлов, фото, видео и архивов.',
    'Մեծ ծավալ ֆայլերի, լուսանկարների, տեսանյութերի և արխիվների պահպանման համար։',
    'Large capacity for files, photos, videos and archives.'] },
  { re: /^док-станция/i, t: ['Док-станция', 'Դոկ-կայան', 'Docking station'], p: [
    'Быстрое подключение накопителей или периферии через один разъём.',
    'Կուտակիչների կամ ծայրամասային սարքերի արագ միացում մեկ միակցիչով։',
    'Connect drives or accessories quickly through one port.'] },
  { re: /^блок питания/i, t: ['Блок питания', 'Սնուցման բլոկ', 'Power supply'], p: [
    'Стабильное питание всех компонентов компьютера.',
    'Համակարգչի բոլոր բաղադրիչների կայուն սնուցում։',
    'Stable power for every component of the PC.'] },
  { re: /^корпус/i, t: ['Корпус для ПК', 'Համակարգչի իրան', 'PC case'], p: [
    'Основа для сборки компьютера: защищает комплектующие и обеспечивает их охлаждение.',
    'Համակարգչի հավաքի հիմքը․ պաշտպանում է բաղադրիչները և ապահովում դրանց հովացումը։',
    'The base of a PC build: it protects the parts and keeps them cool.'] },
  { re: /^(передняя|боковая) панель корпуса/i, t: ['Панель корпуса', 'Իրանի վահանակ', 'Case panel'], p: [
    'Запасная или дополнительная панель для корпуса ПК.', 'Լրացուցիչ կամ փոխարինող վահանակ համակարգչի իրանի համար։', 'A spare or extra panel for a PC case.'] },
  { re: /^кулер система жидкост|^система жидкост/i, t: ['Система жидкостного охлаждения', 'Ջրային հովացման համակարգ', 'Liquid CPU cooler'], p: [
    'Эффективно охлаждает процессор и работает тише воздушного кулера под нагрузкой.',
    'Արդյունավետ հովացնում է պրոցեսորը և ծանրաբեռնվածության տակ ավելի հանգիստ է աշխատում։',
    'Cools the CPU efficiently and stays quieter under load than most air coolers.'] },
  { re: /^кулер вентилятор|^вентилятор/i, t: ['Вентилятор для корпуса', 'Իրանի օդափոխիչ', 'Case fan'], p: [
    'Улучшает поток воздуха в корпусе и снижает температуру комплектующих.',
    'Բարելավում է օդի հոսքը իրանում և իջեցնում բաղադրիչների ջերմաստիճանը։',
    'Improves airflow in the case and lowers component temperatures.'] },
  { re: /^кулер для ноутбука|^кулер\/столик для ноутбука/i, t: ['Охлаждающая подставка для ноутбука', 'Նոութբուքի հովացնող տակդիր', 'Laptop cooling pad'], p: [
    'Снижает нагрев ноутбука и поднимает его до удобной высоты.',
    'Նվազեցնում է նոութբուքի տաքացումը և բարձրացնում այն հարմար բարձրության։',
    'Keeps the laptop cooler and raises it to a comfortable height.'] },
  { re: /^кулер/i, t: ['Кулер для процессора', 'Պրոցեսորի հովացուցիչ', 'CPU cooler'], p: [
    'Отводит тепло от процессора, чтобы он работал быстро и стабильно.',
    'Հեռացնում է պրոցեսորի ջերմությունը, որպեսզի այն աշխատի արագ և կայուն։',
    'Takes heat away from the CPU so it runs fast and stable.'] },
  { re: /^термопаст/i, t: ['Термопаста', 'Ջերմամածուկ', 'Thermal paste'], p: [
    'Улучшает передачу тепла от процессора или видеочипа к радиатору.',
    'Բարելավում է ջերմափոխանցումը պրոցեսորից կամ վիդեոչիպից ռադիատոր։',
    'Improves heat transfer from the CPU or GPU to the cooler.'] },
  { re: /^термопрокладк/i, t: ['Термопрокладка', 'Ջերմատակդիր', 'Thermal pad'], p: [
    'Отводит тепло от чипов памяти, VRM и накопителей.', 'Հեռացնում է ջերմությունը հիշողության չիպերից, VRM-ից և կուտակիչներից։', 'Moves heat away from memory chips, VRMs and drives.'] },
  { re: /^радиатор/i, t: ['Радиатор охлаждения', 'Հովացման ռադիատոր', 'Heatsink'], p: [
    'Снижает температуру накопителя при долгой нагрузке.', 'Իջեցնում է կուտակիչի ջերմաստիճանը երկար ծանրաբեռնվածության ժամանակ։', 'Keeps the drive cooler under long loads.'] },
  { re: /^мышь игров|^мышь.*gaming/i, t: ['Игровая мышь', 'Խաղային մկնիկ', 'Gaming mouse'], p: [
    'Точный сенсор и удобная форма для игр.', 'Ճշգրիտ սենսոր և հարմար ձև խաղերի համար։', 'A precise sensor and a comfortable shape for gaming.'] },
  { re: /^мышь беспровод/i, t: ['Беспроводная мышь', 'Անլար մկնիկ', 'Wireless mouse'], p: [
    'Без провода на столе — для дома, офиса и поездок с ноутбуком.', 'Առանց լարի՝ տան, գրասենյակի և նոութբուքով ճամփորդությունների համար։', 'No cable on the desk — for home, office and travel with a laptop.'] },
  { re: /^мышь/i, t: ['Мышь', 'Մկնիկ', 'Mouse'], p: [
    'Для повседневной работы за компьютером дома и в офисе.', 'Համակարգչով ամենօրյա աշխատանքի համար՝ տանը և գրասենյակում։', 'For everyday computer work at home and in the office.'] },
  { re: /^коврик/i, t: ['Коврик для мыши', 'Մկնիկի գորգիկ', 'Mouse pad'], p: [
    'Ровное скольжение мыши и точное позиционирование курсора.', 'Մկնիկի հարթ սահք և կուրսորի ճշգրիտ դիրքավորում։', 'Smooth glide and accurate cursor control.'] },
  { re: /^клавиатура ?\+ ?мышь/i, t: ['Комплект клавиатура и мышь', 'Ստեղնաշար և մկնիկ հավաքածու', 'Keyboard and mouse set'], p: [
    'Клавиатура и мышь одного стиля в одном комплекте.', 'Նույն ոճի ստեղնաշար և մկնիկ մեկ հավաքածուում։', 'A matching keyboard and mouse in one set.'] },
  { re: /^клавиатура беспровод/i, t: ['Беспроводная клавиатура', 'Անլար ստեղնաշար', 'Wireless keyboard'], p: [
    'Свободное рабочее место без лишних проводов.', 'Ազատ աշխատատեղ՝ առանց ավելորդ լարերի։', 'A tidy desk without extra cables.'] },
  { re: /^клавиатура/i, t: ['Клавиатура', 'Ստեղնաշար', 'Keyboard'], p: [
    'Для набора текста, работы и игр.', 'Տեքստ հավաքելու, աշխատանքի և խաղերի համար։', 'For typing, work and games.'] },
  { re: /^наушники с микрофоном беспровод|^наушники беспровод/i, t: ['Беспроводные наушники', 'Անլար ականջակալներ', 'Wireless headphones'], p: [
    'Для музыки, звонков и онлайн-встреч без провода.', 'Երաժշտության, զանգերի և առցանց հանդիպումների համար՝ առանց լարի։', 'For music, calls and online meetings without a cable.'] },
  { re: /^наушники/i, t: ['Наушники с микрофоном', 'Ականջակալներ խոսափողով', 'Headset'], p: [
    'Для игр, звонков, онлайн-уроков и музыки.', 'Խաղերի, զանգերի, առցանց դասերի և երաժշտության համար։', 'For games, calls, online lessons and music.'] },
  { re: /^микрофон/i, t: ['Микрофон', 'Խոսափող', 'Microphone'], p: [
    'Для звонков, стримов и записи голоса.', 'Զանգերի, սթրիմների և ձայնագրման համար։', 'For calls, streaming and voice recording.'] },
  { re: /^умная колонка/i, t: ['Умная колонка', 'Խելացի բարձրախոս', 'Smart speaker'], p: [
    'Музыка и голосовой помощник дома.', 'Երաժշտություն և ձայնային օգնական տանը։', 'Music and a voice assistant at home.'] },
  { re: /^колонк|^саундбар/i, t: ['Акустическая система', 'Բարձրախոսներ', 'Speakers'], p: [
    'Для музыки, фильмов и игр за компьютером.', 'Երաժշտության, ֆիլմերի և խաղերի համար՝ համակարգչի մոտ։', 'For music, movies and games at your computer.'] },
  { re: /^веб-камер/i, t: ['Веб-камера', 'Վեբ-տեսախցիկ', 'Webcam'], p: [
    'Для видеозвонков, онлайн-уроков и встреч.', 'Տեսազանգերի, առցանց դասերի և հանդիպումների համար։', 'For video calls, online lessons and meetings.'] },
  { re: /^джойстик/i, t: ['Игровой контроллер', 'Խաղային կառավարիչ', 'Game controller'], p: [
    'Удобное управление в играх на ПК.', 'Հարմար կառավարում համակարգչային խաղերում։', 'Comfortable control in PC games.'] },
  { re: /^презентацион/i, t: ['Презентер', 'Պրեզենտեր', 'Presenter'], p: [
    'Листайте слайды на расстоянии от компьютера.', 'Թերթեք սլայդները համակարգչից հեռու։', 'Change slides from across the room.'] },
  { re: /^графический планшет/i, t: ['Графический планшет', 'Գրաֆիկական պլանշետ', 'Drawing tablet'], p: [
    'Для рисования, ретуши и рукописного ввода.', 'Նկարչության, ռետուշի և ձեռագիր մուտքագրման համար։', 'For drawing, photo retouching and handwriting.'] },
  { re: /^кресло/i, t: ['Игровое кресло', 'Խաղային աթոռ', 'Gaming chair'], p: [
    'Удобная посадка для долгих часов за компьютером.', 'Հարմար նստելու համար համակարգչի մոտ երկար ժամեր անցկացնելիս։', 'Comfortable seating for long hours at the computer.'] },
  { re: /^принтер.*мфу/i, t: ['МФУ', 'Բազմաֆունկցիոնալ տպիչ', 'Multifunction printer'], p: [
    'Печать, копирование и сканирование в одном устройстве.', 'Տպում, պատճենում և սկանավորում մեկ սարքում։', 'Print, copy and scan in one device.'] },
  { re: /^принтер/i, t: ['Принтер', 'Տպիչ', 'Printer'], p: [
    'Для печати документов дома и в офисе.', 'Փաստաթղթերի տպման համար՝ տանը և գրասենյակում։', 'For printing documents at home and in the office.'] },
  { re: /^ибп|^источник бесперебойн/i, t: ['ИБП', 'Անխափան սնուցման սարք (UPS)', 'UPS'], p: [
    'Защищает технику от скачков напряжения и даёт время сохранить работу при отключении света.',
    'Պաշտպանում է սարքերը լարման թռիչքներից և ժամանակ է տալիս պահպանելու աշխատանքը հոսանքի անջատման դեպքում։',
    'Protects your equipment from power surges and gives you time to save your work in a blackout.'] },
  { re: /^аккумулятор для ибп/i, t: ['Аккумулятор для ИБП', 'UPS-ի մարտկոց', 'UPS battery'], p: [
    'Замена батареи возвращает ИБП прежнее время автономной работы.', 'Մարտկոցի փոխարինումը UPS-ին վերադարձնում է ինքնավար աշխատանքի ժամանակը։', 'A new battery restores your UPS backup time.'] },
  { re: /^автоматический стабилизатор|^стабилизатор/i, t: ['Стабилизатор напряжения', 'Լարման կայունացուցիչ', 'Voltage regulator'], p: [
    'Выравнивает напряжение в сети и защищает технику.', 'Հավասարեցնում է ցանցի լարումը և պաշտպանում սարքերը։', 'Keeps mains voltage steady and protects your devices.'] },
  { re: /^сетевой фильтр|^удлинитель|^разветвитель питания/i, t: ['Сетевой фильтр', 'Ցանցային զտիչ', 'Surge protector'], p: [
    'Несколько розеток и защита техники от помех и скачков напряжения.', 'Մի քանի վարդակ և սարքերի պաշտպանություն խանգարումներից ու լարման թռիչքներից։', 'Several outlets plus protection from interference and surges.'] },
  { re: /^источник питания/i, t: ['Внешний аккумулятор', 'Արտաքին մարտկոց (պաուերբանկ)', 'Power bank'], p: [
    'Зарядка телефона и гаджетов в дороге.', 'Հեռախոսի և սարքերի լիցքավորում ճանապարհին։', 'Charge your phone and gadgets on the go.'] },
  { re: /^батарейк/i, t: ['Батарейка', 'Մարտկոց', 'Battery'], p: [
    'Для пультов, мышей, клавиатур и других устройств.', 'Հեռակառավարման վահանակների, մկնիկների, ստեղնաշարերի և այլ սարքերի համար։', 'For remotes, mice, keyboards and other devices.'] },
  { re: /^беспроводное зарядное/i, t: ['Беспроводное зарядное устройство', 'Անլար լիցքավորիչ', 'Wireless charger'], p: [
    'Зарядка смартфона без кабеля — просто положите его сверху.', 'Սմարթֆոնի լիցքավորում առանց մալուխի․ պարզապես դրեք վրան։', 'Charge your phone without a cable — just put it on top.'] },
  { re: /^зарядное устройство/i, t: ['Зарядное устройство', 'Լիցքավորիչ', 'Charger'], p: [
    'Для зарядки ноутбука или гаджетов.', 'Նոութբուքի կամ սարքերի լիցքավորման համար։', 'For charging a laptop or gadgets.'] },
  { re: /^точка доступа|^роутер|^маршрутизатор/i, t: ['Wi-Fi роутер', 'Wi-Fi ռաութեր', 'Wi-Fi router'], p: [
    'Раздаёт интернет по Wi-Fi и кабелю дома и в офисе.', 'Տարածում է ինտերնետը Wi-Fi-ով և մալուխով՝ տանը և գրասենյակում։', 'Shares the internet over Wi-Fi and cable at home or in the office.'] },
  { re: /^kvm/i, t: ['KVM-переключатель', 'KVM փոխարկիչ', 'KVM switch'], p: [
    'Управление несколькими компьютерами с одной клавиатуры, мыши и монитора.', 'Մի քանի համակարգչի կառավարում մեկ ստեղնաշարով, մկնիկով և մոնիտորով։', 'Control several computers from one keyboard, mouse and monitor.'] },
  { re: /^коммуникатор usb|^коммуникатор.*hub/i, t: ['USB-хаб', 'USB հաբ', 'USB hub'], p: [
    'Добавляет порты к ноутбуку или компьютеру.', 'Ավելացնում է պորտեր նոութբուքին կամ համակարգչին։', 'Adds ports to your laptop or computer.'] },
  { re: /^коммуникатор|^коммутатор/i, t: ['Сетевой коммутатор', 'Ցանցային կոմուտատոր (սվիչ)', 'Network switch'], p: [
    'Объединяет компьютеры, принтеры и другие устройства в одну проводную сеть.',
    'Միավորում է համակարգիչները, տպիչները և այլ սարքեր մեկ լարային ցանցում։',
    'Connects computers, printers and other devices into one wired network.'] },
  { re: /^сетевая карт|^сетевой адаптер/i, t: ['Сетевой адаптер', 'Ցանցային ադապտեր', 'Network adapter'], p: [
    'Добавляет компьютеру проводное или беспроводное подключение к сети.', 'Համակարգչին ավելացնում է լարային կամ անլար ցանցային միացում։', 'Adds a wired or wireless network connection to a computer.'] },
  { re: /^сетевая антенна/i, t: ['Сетевая антенна', 'Ցանցային ալեհավաք', 'Network antenna'], p: [
    'Улучшает приём и дальность беспроводного сигнала.', 'Բարելավում է անլար ազդանշանի ընդունումը և հեռահարությունը։', 'Improves wireless signal reception and range.'] },
  { re: /^патч-панел/i, t: ['Патч-панель', 'Պատչ-պանել', 'Patch panel'], p: [
    'Аккуратная коммутация кабелей в серверном шкафу.', 'Մալուխների կոկիկ միացում սերվերային պահարանում։', 'Neat cable termination in a network rack.'] },
  { re: /^шкаф/i, t: ['Сетевой шкаф', 'Ցանցային պահարան', 'Network rack'], p: [
    'Для размещения сетевого оборудования.', 'Ցանցային սարքավորումների տեղադրման համար։', 'For mounting network equipment.'] },
  { re: /^коннектор|^соединитель|^сплиттер/i, t: ['Сетевой коннектор', 'Ցանցային միակցիչ', 'Network connector'], p: [
    'Для монтажа и соединения сетевых кабелей.', 'Ցանցային մալուխների մոնտաժի և միացման համար։', 'For building and joining network cables.'] },
  { re: /^инструмент/i, t: ['Сетевой инструмент', 'Ցանցային գործիք', 'Network tool'], p: [
    'Для монтажа и обслуживания кабельной сети.', 'Մալուխային ցանցի մոնտաժի և սպասարկման համար։', 'For installing and servicing cable networks.'] },
  { re: /^кабель питания/i, t: ['Кабель питания', 'Սնուցման մալուխ', 'Power cable'], p: [
    'Для подключения техники к электросети.', 'Սարքերը էլեկտրական ցանցին միացնելու համար։', 'For connecting devices to mains power.'] },
  { re: /^кабель.*(utp|ftp|patch|cat)/i, t: ['Сетевой кабель', 'Ցանցային մալուխ', 'Network cable'], p: [
    'Для подключения компьютера, роутера или коммутатора к проводной сети.', 'Համակարգիչը, ռաութերը կամ կոմուտատորը լարային ցանցին միացնելու համար։', 'Connects a computer, router or switch to a wired network.'] },
  { re: /^кабельный ввод/i, t: ['Кабельный ввод', 'Մալուխային մուտք', 'Cable entry'], p: [
    'Аккуратный вывод кабелей через стол или панель.', 'Մալուխների կոկիկ անցկացում սեղանի կամ վահանակի միջով։', 'A neat way to run cables through a desk or panel.'] },
  { re: /^кабельный органайзер/i, t: ['Органайзер для кабелей', 'Մալուխների կազմակերպիչ', 'Cable organiser'], p: [
    'Порядок с проводами на рабочем месте.', 'Կարգուկանոն լարերի հետ աշխատատեղում։', 'Keeps the cables on your desk tidy.'] },
  { re: /^кабель/i, t: ['Кабель', 'Մալուխ', 'Cable'], p: [
    'Для подключения компьютера, монитора и других устройств.', 'Համակարգիչը, մոնիտորը և այլ սարքեր միացնելու համար։', 'For connecting computers, monitors and other devices.'] },
  { re: /^адаптер bluetooth|^bluetooth-при/i, t: ['Bluetooth-адаптер', 'Bluetooth ադապտեր', 'Bluetooth adapter'], p: [
    'Добавляет Bluetooth для беспроводных наушников, колонок, мышей и клавиатур.', 'Ավելացնում է Bluetooth անլար ականջակալների, բարձրախոսների, մկնիկների և ստեղնաշարերի համար։', 'Adds Bluetooth for wireless headphones, speakers, mice and keyboards.'] },
  { re: /^адаптер|^переходник/i, t: ['Переходник', 'Ադապտեր', 'Adapter'], p: [
    'Соединяет устройства с разными разъёмами.', 'Միացնում է տարբեր միակցիչներով սարքերը։', 'Connects devices with different ports.'] },
  { re: /^карт-ридер/i, t: ['Картридер', 'Քարտ-ընթերցիչ', 'Card reader'], p: [
    'Для чтения карт памяти фотоаппаратов, телефонов и камер.', 'Լուսանկարչական ապարատների, հեռախոսների և տեսախցիկների հիշողության քարտերը կարդալու համար։', 'Reads memory cards from cameras and phones.'] },
  { re: /^карта памяти/i, t: ['Карта памяти', 'Հիշողության քարտ', 'Memory card'], p: [
    'Дополнительное место для фото, видео и файлов в телефоне, камере или планшете.', 'Լրացուցիչ տեղ լուսանկարների, տեսանյութերի և ֆայլերի համար հեռախոսում, տեսախցիկում կամ պլանշետում։', 'Extra space for photos, videos and files in a phone, camera or tablet.'] },
  { re: /^флешка/i, t: ['USB-флешка', 'USB ֆլեշ կրիչ', 'USB flash drive'], p: [
    'Для переноса и хранения файлов.', 'Ֆայլերի տեղափոխման և պահպանման համար։', 'For carrying and storing files.'] },
  { re: /^дисковод/i, t: ['Оптический привод', 'Սկավառակակիր', 'Optical drive'], p: [
    'Для чтения и записи CD и DVD.', 'CD և DVD սկավառակներ կարդալու և ձայնագրելու համար։', 'Reads and writes CDs and DVDs.'] },
  { re: /^звуковая карта/i, t: ['Звуковая карта', 'Ձայնային քարտ', 'Sound card'], p: [
    'Дополнительный аудиовыход и вход для микрофона.', 'Լրացուցիչ աուդիո ելք և խոսափողի մուտք։', 'An extra audio output and microphone input.'] },
  { re: /^контроллер/i, t: ['Контроллер', 'Կոնտրոլեր', 'Controller card'], p: [
    'Добавляет компьютеру дополнительные порты.', 'Համակարգչին ավելացնում է լրացուցիչ պորտեր։', 'Adds extra ports to a computer.'] },
  { re: /^сумка.*ноутбук|^сумка\/чехол/i, t: ['Сумка для ноутбука', 'Նոութբուքի պայուսակ', 'Laptop bag'], p: [
    'Защищает ноутбук в дороге, есть место для зарядки и мелочей.', 'Պաշտպանում է նոութբուքը ճանապարհին, տեղ կա լիցքավորիչի և մանրուքների համար։', 'Protects the laptop on the way, with room for the charger and small items.'] },
  { re: /^сумка/i, t: ['Сумка', 'Պայուսակ', 'Bag'], p: [
    'Защищает технику при переноске.', 'Պաշտպանում է սարքերը տեղափոխելիս։', 'Protects your gear while you carry it.'] },
  { re: /^подставка для ноутбука/i, t: ['Подставка для ноутбука', 'Նոութբուքի տակդիր', 'Laptop stand'], p: [
    'Поднимает экран до уровня глаз — удобнее шее и спине.', 'Բարձրացնում է էկրանը աչքերի մակարդակին՝ ավելի հարմար պարանոցի և մեջքի համար։', 'Raises the screen to eye level — easier on your neck and back.'] },
  { re: /^подставка|^кронштейн/i, t: ['Подставка', 'Տակդիր', 'Stand'], p: [
    'Удобное и надёжное размещение техники.', 'Սարքերի հարմար և հուսալի տեղադրում։', 'A convenient and secure place for your equipment.'] },
  { re: /^смарт-час/i, t: ['Смарт-часы', 'Սմարթ ժամացույց', 'Smartwatch'], p: [
    'Уведомления, шаги, пульс и тренировки на запястье.', 'Ծանուցումներ, քայլեր, զարկերակ և մարզումներ ձեռքի դաստակին։', 'Notifications, steps, heart rate and workouts on your wrist.'] },
  { re: /^телефон/i, t: ['Смартфон', 'Սմարթֆոն', 'Smartphone'], p: [
    'Связь, интернет, фото и приложения в одном устройстве.', 'Կապ, ինտերնետ, լուսանկարներ և հավելվածներ մեկ սարքում։', 'Calls, internet, photos and apps in one device.'] },
  { re: /^держатель/i, t: ['Держатель для смартфона', 'Սմարթֆոնի բռնիչ', 'Phone holder'], p: [
    'Надёжно держит смартфон.', 'Հուսալիորեն պահում է սմարթֆոնը։', 'Holds your phone securely.'] },
  { re: /^чистящ/i, t: ['Чистящее средство', 'Մաքրող միջոց', 'Cleaning product'], p: [
    'Для чистки компьютера, клавиатуры и электроники.', 'Համակարգչի, ստեղնաշարի և էլեկտրոնիկայի մաքրման համար։', 'For cleaning computers, keyboards and electronics.'] },
];
const FALLBACK = { t: ['Товар', 'Ապրանք', 'Product'] as L3, p: ['', '', ''] as L3 };

/** spec keys worth showing first, in this order; the rest follow in parser order */
const PRIORITY = ['screen', 'resolution', 'panel', 'hz', 'cpu_model', 'cpu', 'ram', 'storage', 'storage_type', 'gpu', 'vram', 'capacity',
  'iface', 'read_mb', 'psu_w', 'power_w', 'cert', 'socket', 'chipset', 'form', 'wifi', 'speed', 'ports', 'poe', 'va', 'dpi', 'conn', 'usb', 'length', 'os', 'color'];
const YESNO: Record<string, L3> = { yes: ['да', 'այո', 'yes'], no: ['нет', 'ոչ', 'no'] };
const COLORS: Record<string, [string, string]> = {
  Black: ['чёрный', 'սև'], White: ['белый', 'սպիտակ'], Silver: ['серебристый', 'արծաթագույն'], Gray: ['серый', 'մոխրագույն'],
  Blue: ['синий', 'կապույտ'], Red: ['красный', 'կարմիր'], Green: ['зелёный', 'կանաչ'], Pink: ['розовый', 'վարդագույն'],
  Gold: ['золотистый', 'ոսկեգույն'], Purple: ['фиолетовый', 'մանուշակագույն'], Yellow: ['жёлтый', 'դեղին'], Orange: ['оранжевый', 'նարնջագույն'],
  Rose: ['розовый', 'վարդագույն'], Multicolor: ['разноцветный', 'բազմագույն'], Transparent: ['прозрачный', 'թափանցիկ'],
};
/** boolean specs said as a word in the short summary (wireless: yes → "wireless") */
const FLAG: Record<string, L3> = { wireless: ['беспроводная', 'անլար', 'wireless'], touch: ['сенсорный', 'սենսորային', 'touch'],
  rgb: ['RGB-подсветка', 'RGB լուսավորություն', 'RGB lighting'], mech: ['механическая', 'մեխանիկական', 'mechanical'] };

/** Tokens of the led.am fields (specs.ts; the site has the same list in web/src/lib/i18n.ts TOKENS). */
const TOKENS: Record<string, Record<string, L3>> = {
  gaming: { gaming: ['игровой', 'խաղային', 'gaming'], regular: ['обычный', 'սովորական', 'regular'] },
  wireless: { yes: ['без провода', 'անլար', 'wireless'], no: ['с проводом', 'լարով', 'wired'] },
  mic: { yes: ['с микрофоном', 'խոսափողով', 'with microphone'], no: ['без микрофона', 'առանց խոսափողի', 'without microphone'] },
  power_src: { usb: ['от USB', 'USB-ից', 'USB'], battery: ['от аккумуляторов', 'մարտկոցից', 'battery'], mains: ['от эл. сети', 'էլ. ցանցից', 'mains'] },
  cool_type: { air: ['активное', 'ակտիվ', 'active (air)'], water: ['водяное', 'ջրային', 'liquid'] },
  cooler_for: { cpu: ['для процессора', 'պրոցեսորի համար', 'for CPU'], case: ['для корпуса', 'իրանի համար', 'for case'] },
  bag_type: { backpack: ['рюкзак', 'ուսապարկ', 'backpack'], sleeve: ['чехол', 'պատյան', 'sleeve'], bag: ['сумка', 'պայուսակ', 'bag'], camera: ['для фото-видеокамер', 'ֆոտո-տեսախցիկի համար', 'for cameras'] },
  printer_type: { laserbw: ['лазерный Ч/Б', 'լազերային սև-սպիտակ', 'mono laser'], laserc: ['лазерный цветной', 'լազերային գունավոր', 'colour laser'], laser3: ['лазерный 3-в-1', 'լազերային 3-ը 1-ում', 'laser 3-in-1'], laser4: ['лазерный 4-в-1', 'լազերային 4-ը 1-ում', 'laser 4-in-1'], laserc3: ['лазерный цветной 3-в-1', 'լազերային գունավոր 3-ը 1-ում', 'colour laser 3-in-1'], ink: ['струйный цветной', 'շիթային գունավոր', 'colour inkjet'], ink3: ['струйный 3-в-1', 'շիթային 3-ը 1-ում', 'inkjet 3-in-1'] },
  router_type: { router: ['роутер', 'ռոութեր', 'router'], ap: ['точка доступа', 'մուտքի կետ', 'access point'] },
  material: { fabric: ['ткань', 'գործվածք', 'fabric'], nylon: ['нейлон', 'նեյլոն', 'nylon'], leatherette: ['заменитель кожи', 'արհեստական կաշի', 'leatherette'] },
  switch_type: { desktop: ['настольный', 'սեղանի', 'desktop'], kvm: ['KVM', 'KVM', 'KVM'], rack: ['Rackmount', 'Rackmount', 'Rackmount'] },
  placement: { internal: ['внутренний', 'ներքին', 'internal'], external: ['внешний', 'արտաքին', 'external'] },
};
export function val(k: string, v: string, l: Lang): string {
  if (TOKENS[k]?.[v]) return TOKENS[k][v][LI[l]];
  if (k === 'os' && v === 'no') return ['без ОС', 'առանց ՕՀ', 'no OS'][LI[l]];
  if (v === 'integrated') return ['встроенная', 'ներկառուցված', 'integrated'][LI[l]];
  if (YESNO[v]) return YESNO[v][LI[l]];
  if (k === 'color' && l !== 'en' && COLORS[v]) return COLORS[v][l === 'ru' ? 0 : 1];
  if (k === 'color' && l === 'en') return v.toLowerCase();
  return v;
}

const isArm = (s: string) => /[Ա-և]/.test(s) && !/[À-ÿ]/.test(s);
const cut = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n).replace(/[\s,;:–—-]+\S*$/, '').trim());
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Монитор 24" LG 24U41YA-B (FHD …)" → brand 'LG', model 'LG 24U41YA-B' (brand written as identify() spells it) */
export function modelOf(name: string, brand: string): string {
  let s = name.replace(/\s*\(.*$/, '').trim();
  const i = brand ? s.toLowerCase().indexOf(brand.toLowerCase()) : -1;
  if (i >= 0) s = brand + s.slice(i + brand.length);
  else s = s.replace(/^[^A-Za-z0-9]*?(?=[A-Za-z0-9])/, '');
  s = s.replace(/\s\d{1,2}(?:[.,]\d)?\s?(?:"|″|''|inch)(?=\s|$)/gi, ' '); // screen size is a spec, not part of the model
  return s.replace(/\s+/g, ' ').replace(/[,;\s]+$/, '').trim();
}

/** Type words of a product in the three languages and the sentence "what it is for" (also used by onlineajurd-map.ts). */
export function typeOf(name: string, nameHy: string | null | undefined, brand: string): { t: L3; p: L3 } {
  const type: { t: L3; p: L3; bare?: L3 } = TYPES.find((x) => x.re.test(name.trim())) || FALLBACK;
  // a type the dictionary doesn't know: the Armenian words before the brand in Марка2, when they are clean Armenian
  if (type === FALLBACK && nameHy && brand) {
    const j = nameHy.toLowerCase().indexOf(brand.toLowerCase());
    const pre = j > 0 ? nameHy.slice(0, j).split(/\s+/).filter((w) => w && !/\d|["″]/.test(w)).join(' ').trim() : '';
    if (pre && isArm(pre) && pre.length <= 40) return { t: [type.t[0], pre, type.t[2]], p: type.p };
  }
  return type.bare && NO_MEMORY.test(name) ? { t: type.t, p: type.bare } : type;
}
/** lower-case only a word-like first letter (keeps SSD, USB, Bluetooth, Wi-Fi as written) */
export const lower = (T: string) => (/^[A-ZА-ЯЁԱ-Ֆ][a-zа-яёա-ֆ]/.test(T) && !/^(Bluetooth|Wi-Fi|USB|KVM|SSD|SODIMM)/.test(T) ? T.charAt(0).toLowerCase() + T.slice(1) : T);
/** the product's spec keys, the telling ones first */
const specKeys = (specs: Record<string, string>) => Object.keys(specs).filter((k) => SPECS[k] && specs[k])
  .sort((a, b) => (PRIORITY.indexOf(a) + 1 || 99) - (PRIORITY.indexOf(b) + 1 || 99));
/** Values that say nothing without the name of the spec: a bare number ("12" cores), yes, no, integrated (graphics), regular (not for games). */
const MUTE = /^(?:[\d.,]+|yes|no|integrated|regular)$/;
/** short summary: the first values that speak for themselves (flags as words, colour left out) */
export function highlights(specs: Record<string, string>, l: Lang, max = 4): string[] {
  const hl: string[] = [];
  for (const k of specKeys(specs)) {
    const v = specs[k];
    if (FLAG[k]) { if (v === 'yes') hl.push(FLAG[k][LI[l]]); continue; }
    if (k === 'cpu' && specs.cpu_model) continue;
    if (MUTE.test(v) || k === 'color' || k === 'material' || k === 'storage_type') continue;
    hl.push(k === 'storage' && specs.storage_type ? `${v} ${specs.storage_type}` : val(k, v, l));
    if (hl.length >= max) break;
  }
  return hl;
}

export interface SeoInput { name: string; nameHy?: string | null; specs: Record<string, string> }
export type SeoOut = Record<'desc' | 'title' | 'meta', Record<Lang, string>>;

export function seoTexts({ name, nameHy, specs }: SeoInput): SeoOut {
  const brand = identify({ name, brand: null, barcode: null }).brand || '';
  const type = typeOf(name, nameHy, brand);
  const model = modelOf(name, brand) || name;
  const keys = specKeys(specs);
  const out = { desc: {}, title: {}, meta: {} } as SeoOut;
  for (const l of ['ru', 'hy', 'en'] as Lang[]) {
    const T = type.t[LI[l]], t = lower(T);
    const tArt = /[ա-ֆ]$/.test(t) ? t + (/[աեէըիոօ]$|ու$/.test(t) ? 'ն' : 'ը') : t; // Armenian definite article
    const hl = highlights(specs, l);
    const rows = keys.filter((k) => !(FLAG[k] && specs[k] === 'no') && !(k === 'cpu' && specs.cpu_model)).map((k) => `${SPECS[k].names[LI[l]]}: ${val(k, specs[k], l)}`);
    const where = ['в Ереване', 'Երևանում', 'in Yerevan'][LI[l]];
    // ── title: "<Type> <model>[, spec] — купить в Ереване", ≤ 55 (the site adds " — LED Computers")
    const buy = [' — купить в Ереване', ' — գնել Երևանում', ' — buy in Yerevan'][LI[l]];
    let title = `${T} ${model}`;
    if (title.length > 55) title = cut(model, 55);
    if (hl[0] && (title + ', ' + hl[0] + buy).length <= 55) title += ', ' + hl[0];
    if ((title + buy).length <= 55) title += buy;
    out.title[l] = title;
    // ── meta: 120–160 chars
    const tail = [
      ' Цена в драмах, доставка по Армении, рассрочка — LED Computers.',
      ' Գինը դրամով, առաքում ամբողջ Հայաստանում, ապառիկ — LED Computers։',
      ' Price in AMD, delivery across Armenia, installments — LED Computers.'][LI[l]];
    const lead = [`Купить ${t} ${model} ${where}`, `Գնեք ${model} ${t} ${where}`, `Buy the ${model} ${t} ${where}`][LI[l]];
    let meta = lead + (l === 'hy' ? '։' : '.');
    for (let n = hl.length; n >= 0; n--) {
      const m = lead + (n ? ': ' + hl.slice(0, n).join(', ') : '') + (l === 'hy' ? '։' : '.') + tail;
      if (m.length <= 160 || n === 0) { meta = m.length <= 160 ? m : cut(lead + (l === 'hy' ? '։' : '.') + tail, 160); break; }
    }
    // short meta (few specs): add the "what it is for" sentence when it fits
    if (meta.length < 120 && type.p[LI[l]]) {
      const end = meta.lastIndexOf(tail);
      const m2 = meta.slice(0, end) + ' ' + type.p[LI[l]] + tail;
      const m3 = meta.slice(0, end) + ' ' + ['Консультация специалиста перед покупкой.', 'Մասնագետի խորհրդատվություն գնելուց առաջ։', 'Expert advice before you buy.'][LI[l]] + tail;
      if (end > 0) meta = m2.length <= 160 ? m2 : m3.length <= 160 ? m3 : meta;
    }
    out.meta[l] = meta;
    // ── description: intro + use, key specs, where to buy
    const h3 = hl.slice(0, 3).join(', ');
    const intro = l === 'hy' ? `${model} ${t}${h3 ? `՝ ${h3}` : ''}։` : `${T} ${model}${h3 ? `: ${h3}` : ''}.`;
    const paras = [[intro, type.p[LI[l]]].filter(Boolean).join(' ')];
    if (rows.length >= 2) paras.push([['Основные характеристики', 'Հիմնական բնութագրեր', 'Key specifications'][LI[l]] + ':', ...rows.map((r) => '• ' + r)].join('\n'));
    paras.push([
      `Купить ${model} можно в магазине LED Computers в Ереване или заказать на сайте с доставкой по всей Армении. Доступна покупка в рассрочку. Перед покупкой наш консультант поможет проверить совместимость и подобрать подходящую модель.`,
      `${model} ${tArt} կարող եք գնել LED Computers խանութում՝ Երևանում, կամ պատվիրել կայքում՝ առաքումով ամբողջ Հայաստանում։ Հնարավոր է գնել ապառիկով։ Մեր խորհրդատուն կօգնի ստուգել համատեղելիությունը և ընտրել ճիշտ մոդելը։`,
      `You can buy the ${model} at the LED Computers store in Yerevan or order it on our website with delivery across Armenia. Installment plans are available, and our consultants will help you check compatibility and choose the right model.`][LI[l]]);
    out.desc[l] = paras.join('\n\n');
  }
  return out;
}

const KINDS = ['desc', 'title', 'meta'] as const;
const LANGS: Lang[] = ['hy', 'ru', 'en'];
const IN_STOCK = `p.deleted_at IS NULL AND p.quantity > 0`;
/** some kind/language empty */
const MISSING = `(${KINDS.flatMap((k) => LANGS.map((l) => `COALESCE(p.web->'${k}'->>'${l}', '') = ''`)).join(' OR ')})`;

@Injectable()
export class SeoTextsService implements OnModuleInit {
  private busy = false;
  constructor(@InjectDataSource() private ds: DataSource) {}
  onModuleInit() {
    setTimeout(() => this.fill().catch((e) => console.error('[seo-texts]', e.message)), 90_000);
    setInterval(() => this.fill().catch((e) => console.error('[seo-texts]', e.message)), 10 * 60_000);
  }
  /** fill empty description / SEO fields of in-stock products; returns how many products changed */
  async fill(): Promise<number> {
    if (this.busy) return 0;
    this.busy = true;
    try {
      await loadSpecEdits(this.ds);
      const rows: { id: number; external_id: number; name: string; web: Record<string, Record<string, string>> | null; hy: string | null }[] = await this.ds.query(
        `SELECT p.id, p.external_id, p.name, p.web, m.data->>'Марка2' AS hy FROM products p
         LEFT JOIN mirror_rows m ON m.tbl = 'Товары' AND m.key = p.external_id::text AND m.deleted_at IS NULL
         WHERE ${IN_STOCK} AND ${MISSING} ORDER BY p.id`);
      let n = 0;
      for (const p of rows) {
        const specs = { ...parseSpecs(p.name) } as Record<string, string>;
        for (const [k, v] of Object.entries(specEditsOf(p.name) || {})) { if (k.startsWith('_')) continue; if (v === '') delete specs[k]; else specs[k] = v; }
        const gen = seoTexts({ name: p.name, nameHy: p.hy, specs });
        const web = JSON.parse(JSON.stringify(p.web || {})) as Record<string, Record<string, string>>;
        let changed = false;
        for (const k of KINDS) for (const l of LANGS) {
          if (!(web[k]?.[l] || '').trim() && gen[k][l]) { (web[k] ||= {})[l] = gen[k][l]; changed = true; }
        }
        if (!changed) continue;
        // write only if nobody filled the fields meanwhile
        const r = await this.ds.query(`UPDATE products p SET web = $2::jsonb, updated_at = now() WHERE p.id = $1 AND ${MISSING} RETURNING p.id`, [p.id, JSON.stringify(web)]);
        if (!(Array.isArray(r[0]) ? r[0].length : r.length)) continue;
        await this.ds.query(`INSERT INTO change_log (entity, action, external_id, name, changes) VALUES ('product_web', 'updated', $1, $2, $3)`,
          [p.external_id, p.name, JSON.stringify({ web: [p.web || null, web], by: [null, 'Шаблон SEO (без AI)'] })]);
        n++;
      }
      if (n) { console.log(`[seo-texts] filled ${n} products`); revalidateSite(['products']); }
      return n;
    } finally { this.busy = false; }
  }
}
