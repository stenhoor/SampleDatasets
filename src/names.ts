/**
 * Words the world is named with: people's names by culture, business names, product collections and materials.
 *
 * Written for this dataset from common names and words; any resemblance of a generated person or business to a real
 * one is chance. Each culture keeps its own letters (é, ñ, ß, å, ł, kanji), so text columns carry the scripts and
 * accents a database and a collation have to handle.
 */
import type { Culture } from './geo.ts';
import type { Rng } from './rng.ts';

interface NameSet {
  female: readonly string[];
  male: readonly string[];
  family: readonly string[];
}

const EN: NameSet = {
  female: ['Olivia', 'Emma', 'Ava', 'Sophia', 'Isabella', 'Mia', 'Amelia', 'Harper', 'Evelyn', 'Abigail', 'Emily', 'Elizabeth', 'Sofia', 'Avery', 'Ella', 'Scarlett', 'Grace', 'Chloe', 'Victoria', 'Riley', 'Aria', 'Lily', 'Hannah', 'Zoe', 'Nora', 'Layla', 'Ruby', 'Alice', 'Megan', 'Laura', 'Rachel', 'Karen', 'Susan', 'Linda', 'Patricia', 'Jennifer', 'Maria', 'Nancy', 'Deborah', 'Siobhan', 'Aoife', 'Priya', 'Mei', 'Fatima', 'Keisha'],
  male: ['Liam', 'Noah', 'Oliver', 'Elijah', 'James', 'William', 'Benjamin', 'Lucas', 'Henry', 'Theodore', 'Jack', 'Levi', 'Alexander', 'Jackson', 'Mateo', 'Daniel', 'Michael', 'Mason', 'Sebastian', 'Ethan', 'Logan', 'Owen', 'Samuel', 'Jacob', 'Aiden', 'John', 'Joseph', 'David', 'Robert', 'Thomas', 'Charles', 'Christopher', 'Matthew', 'Anthony', 'Mark', 'Steven', 'Kevin', 'Brian', 'George', 'Cian', 'Rohan', 'Wei', 'Omar', 'Malik', 'Darnell'],
  family: ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez', 'Hernandez', 'Lopez', 'Wilson', 'Anderson', 'Thomas', 'Taylor', 'Moore', 'Jackson', 'Martin', 'Lee', 'Thompson', 'White', 'Harris', 'Clark', 'Lewis', 'Robinson', 'Walker', 'Young', 'Allen', 'King', 'Wright', 'Scott', 'Green', 'Baker', 'Adams', 'Nelson', 'Hill', 'Campbell', 'Mitchell', 'Roberts', 'Carter', 'Phillips', 'Evans', 'Turner', 'Murphy', "O'Brien", 'Kelly', 'Walsh', 'Patel', 'Nguyen', 'Chen', 'Kim', 'Singh', 'Cohen', 'MacDonald', 'Fitzgerald', 'Okafor', 'Kowalski'],
};

const ES: NameSet = {
  female: ['María', 'Sofía', 'Lucía', 'Valentina', 'Camila', 'Isabella', 'Ximena', 'Regina', 'Daniela', 'Fernanda', 'Mariana', 'Guadalupe', 'Paula', 'Carmen', 'Ana', 'Laura', 'Elena', 'Marta', 'Alba', 'Julia', 'Andrea', 'Natalia', 'Rocío', 'Pilar', 'Inés', 'Adriana', 'Gabriela', 'Verónica', 'Patricia', 'Teresa'],
  male: ['José', 'Juan', 'Luis', 'Carlos', 'Miguel', 'Alejandro', 'Santiago', 'Mateo', 'Sebastián', 'Diego', 'Javier', 'Pablo', 'Hugo', 'Daniel', 'Antonio', 'Manuel', 'Francisco', 'Jorge', 'Fernando', 'Ricardo', 'Andrés', 'Rodrigo', 'Emiliano', 'Leonardo', 'Iker', 'Álvaro', 'Rafael', 'Sergio', 'Raúl', 'Ignacio'],
  family: ['García', 'Rodríguez', 'Martínez', 'Hernández', 'López', 'González', 'Pérez', 'Sánchez', 'Ramírez', 'Torres', 'Flores', 'Rivera', 'Gómez', 'Díaz', 'Cruz', 'Morales', 'Reyes', 'Gutiérrez', 'Ortiz', 'Jiménez', 'Ruiz', 'Álvarez', 'Moreno', 'Muñoz', 'Romero', 'Navarro', 'Domínguez', 'Vázquez', 'Castillo', 'Ibáñez', 'Peña', 'Herrera', 'Medina', 'Aguilar', 'Vargas', 'Castro'],
};

const FR: NameSet = {
  female: ['Camille', 'Léa', 'Manon', 'Chloé', 'Emma', 'Inès', 'Jade', 'Louise', 'Zoé', 'Lucie', 'Juliette', 'Margaux', 'Élodie', 'Céline', 'Sophie', 'Isabelle', 'Nathalie', 'Valérie', 'Sandrine', 'Aurélie', 'Mathilde', 'Hélène', 'Geneviève', 'Maëlle', 'Océane', 'Amélie', 'Brigitte', 'Françoise', 'Mélanie', 'Noémie'],
  male: ['Lucas', 'Hugo', 'Louis', 'Gabriel', 'Arthur', 'Jules', 'Raphaël', 'Léo', 'Théo', 'Nathan', 'Thomas', 'Nicolas', 'Julien', 'Mathieu', 'Antoine', 'François', 'Sébastien', 'Olivier', 'Pierre', 'Jérôme', 'Étienne', 'Benoît', 'Guillaume', 'Rémi', 'Cédric', 'Félix', 'Mathis', 'Noé', 'Loïc', 'Yannick'],
  family: ['Martin', 'Bernard', 'Dubois', 'Thomas', 'Robert', 'Richard', 'Petit', 'Durand', 'Leroy', 'Moreau', 'Simon', 'Laurent', 'Lefèvre', 'Michel', 'Garcia', 'David', 'Bertrand', 'Roux', 'Vincent', 'Fournier', 'Morel', 'Girard', 'André', 'Lefebvre', 'Mercier', 'Dupont', 'Lambert', 'Bonnet', 'François', 'Martinez', 'Gagnon', 'Tremblay', 'Côté', 'Bouchard', 'Gauthier', 'Bélanger', 'Lévesque', 'Pelletier'],
};

const DE: NameSet = {
  female: ['Mia', 'Emma', 'Hannah', 'Sophia', 'Lena', 'Lea', 'Leonie', 'Marie', 'Anna', 'Lina', 'Johanna', 'Clara', 'Ursula', 'Monika', 'Petra', 'Sabine', 'Andrea', 'Claudia', 'Birgit', 'Katrin', 'Stefanie', 'Julia', 'Jana', 'Franziska', 'Gisela', 'Heike', 'Jessica', 'Nicole', 'Greta', 'Charlotte'],
  male: ['Ben', 'Paul', 'Jonas', 'Elias', 'Leon', 'Finn', 'Noah', 'Luis', 'Felix', 'Lukas', 'Maximilian', 'Thomas', 'Michael', 'Andreas', 'Stefan', 'Klaus', 'Jürgen', 'Wolfgang', 'Uwe', 'Frank', 'Markus', 'Matthias', 'Tobias', 'Florian', 'Jörg', 'Sven', 'Dieter', 'Günter', 'Moritz', 'Niklas'],
  family: ['Müller', 'Schmidt', 'Schneider', 'Fischer', 'Weber', 'Meyer', 'Wagner', 'Becker', 'Schulz', 'Hoffmann', 'Schäfer', 'Koch', 'Bauer', 'Richter', 'Klein', 'Wolf', 'Schröder', 'Neumann', 'Schwarz', 'Zimmermann', 'Braun', 'Krüger', 'Hofmann', 'Hartmann', 'Lange', 'Schmitt', 'Werner', 'Schmitz', 'Krause', 'Meier', 'Lehmann', 'Köhler', 'Weiß', 'Groß', 'Jäger', 'Vogel'],
};

const NL: NameSet = {
  female: ['Emma', 'Julia', 'Sophie', 'Tess', 'Zoë', 'Anna', 'Fleur', 'Sanne', 'Lotte', 'Eva', 'Lieke', 'Femke', 'Anouk', 'Ilse', 'Marieke', 'Annemiek', 'Ingrid', 'Petra', 'Wilma', 'Esther'],
  male: ['Daan', 'Sem', 'Lucas', 'Levi', 'Finn', 'Jesse', 'Bram', 'Thijs', 'Ruben', 'Lars', 'Joost', 'Pieter', 'Willem', 'Jeroen', 'Maarten', 'Sander', 'Bas', 'Henk', 'Gerrit', 'Koen'],
  family: ['de Jong', 'Jansen', 'de Vries', 'van den Berg', 'van Dijk', 'Bakker', 'Janssen', 'Visser', 'Smit', 'Meijer', 'de Boer', 'Mulder', 'de Groot', 'Bos', 'Vos', 'Peters', 'Hendriks', 'van Leeuwen', 'Dekker', 'Brouwer', 'de Wit', 'Dijkstra', 'Smits', 'de Graaf', 'van der Meer', 'van der Linden', 'Kok', 'Jacobs', 'de Haan', 'Vermeulen'],
};

const IT: NameSet = {
  female: ['Sofia', 'Giulia', 'Aurora', 'Alice', 'Ginevra', 'Emma', 'Giorgia', 'Greta', 'Beatrice', 'Anna', 'Chiara', 'Francesca', 'Elena', 'Valentina', 'Federica', 'Sara', 'Martina', 'Paola', 'Rosa', 'Lucia'],
  male: ['Leonardo', 'Francesco', 'Alessandro', 'Lorenzo', 'Mattia', 'Andrea', 'Gabriele', 'Riccardo', 'Tommaso', 'Edoardo', 'Marco', 'Giuseppe', 'Giovanni', 'Antonio', 'Luca', 'Stefano', 'Paolo', 'Davide', 'Niccolò', 'Salvatore'],
  family: ['Rossi', 'Russo', 'Ferrari', 'Esposito', 'Bianchi', 'Romano', 'Colombo', 'Ricci', 'Marino', 'Greco', 'Bruno', 'Gallo', 'Conti', 'De Luca', 'Mancini', 'Costa', 'Giordano', 'Rizzo', 'Lombardi', 'Moretti', 'Barbieri', 'Fontana', 'Santoro', 'Mariani', 'Rinaldi', 'Caruso', 'Ferrara', 'Galli', 'Martini', "D'Angelo"],
};

const SV: NameSet = {
  female: ['Alice', 'Maja', 'Elsa', 'Astrid', 'Wilma', 'Freja', 'Ebba', 'Saga', 'Ella', 'Agnes', 'Anna', 'Eva', 'Karin', 'Kerstin', 'Ingrid', 'Birgitta', 'Margareta', 'Linnéa', 'Sofie', 'Åsa'],
  male: ['Noah', 'William', 'Hugo', 'Lucas', 'Liam', 'Oscar', 'Elias', 'Vincent', 'Axel', 'Nils', 'Lars', 'Anders', 'Johan', 'Per', 'Erik', 'Karl', 'Mikael', 'Björn', 'Göran', 'Örjan'],
  family: ['Andersson', 'Johansson', 'Karlsson', 'Nilsson', 'Eriksson', 'Larsson', 'Olsson', 'Persson', 'Svensson', 'Gustafsson', 'Pettersson', 'Jonsson', 'Jansson', 'Hansson', 'Bengtsson', 'Jönsson', 'Lindberg', 'Jakobsson', 'Magnusson', 'Lindström', 'Olofsson', 'Lindqvist', 'Lindgren', 'Berg', 'Axelsson', 'Bergström', 'Lundberg', 'Lind', 'Lundgren', 'Söderberg'],
};

const PL: NameSet = {
  female: ['Zuzanna', 'Julia', 'Zofia', 'Hanna', 'Maja', 'Lena', 'Alicja', 'Maria', 'Oliwia', 'Amelia', 'Anna', 'Katarzyna', 'Małgorzata', 'Agnieszka', 'Barbara', 'Ewa', 'Krystyna', 'Elżbieta', 'Magdalena', 'Joanna'],
  male: ['Antoni', 'Jan', 'Aleksander', 'Franciszek', 'Jakub', 'Szymon', 'Filip', 'Mikołaj', 'Wojciech', 'Kacper', 'Piotr', 'Krzysztof', 'Andrzej', 'Tomasz', 'Paweł', 'Marcin', 'Michał', 'Łukasz', 'Grzegorz', 'Stanisław'],
  family: ['Nowak', 'Kowalski', 'Wiśniewski', 'Wójcik', 'Kowalczyk', 'Kamiński', 'Lewandowski', 'Zieliński', 'Szymański', 'Woźniak', 'Dąbrowski', 'Kozłowski', 'Jankowski', 'Mazur', 'Kwiatkowski', 'Krawczyk', 'Piotrowski', 'Grabowski', 'Nowakowski', 'Pawłowski', 'Michalski', 'Nowicki', 'Adamczyk', 'Dudek', 'Zając', 'Wieczorek', 'Jabłoński', 'Król', 'Majewski', 'Olszewski'],
};

// Japanese names: written in kanji, with the romanisation people type into Latin-only systems.
const JA_FEMALE: readonly [string, string][] = [['陽菜', 'Hina'], ['結衣', 'Yui'], ['さくら', 'Sakura'], ['美咲', 'Misaki'], ['葵', 'Aoi'], ['凛', 'Rin'], ['芽依', 'Mei'], ['愛', 'Ai'], ['由美', 'Yumi'], ['恵子', 'Keiko'], ['裕子', 'Yuko'], ['直美', 'Naomi'], ['真由美', 'Mayumi'], ['明美', 'Akemi'], ['花子', 'Hanako'], ['千尋', 'Chihiro']];
const JA_MALE: readonly [string, string][] = [['蓮', 'Ren'], ['陽翔', 'Haruto'], ['湊', 'Minato'], ['大翔', 'Hiroto'], ['悠真', 'Yuma'], ['翔太', 'Shota'], ['拓也', 'Takuya'], ['健太', 'Kenta'], ['大輔', 'Daisuke'], ['誠', 'Makoto'], ['浩', 'Hiroshi'], ['隆', 'Takashi'], ['修', 'Osamu'], ['和也', 'Kazuya'], ['直樹', 'Naoki'], ['一郎', 'Ichiro']];
const JA_FAMILY: readonly [string, string][] = [['佐藤', 'Sato'], ['鈴木', 'Suzuki'], ['高橋', 'Takahashi'], ['田中', 'Tanaka'], ['伊藤', 'Ito'], ['渡辺', 'Watanabe'], ['山本', 'Yamamoto'], ['中村', 'Nakamura'], ['小林', 'Kobayashi'], ['加藤', 'Kato'], ['吉田', 'Yoshida'], ['山田', 'Yamada'], ['佐々木', 'Sasaki'], ['山口', 'Yamaguchi'], ['松本', 'Matsumoto'], ['井上', 'Inoue'], ['木村', 'Kimura'], ['林', 'Hayashi'], ['斎藤', 'Saito'], ['清水', 'Shimizu']];

const SETS: Record<Exclude<Culture, 'ja'>, NameSet> = { en: EN, es: ES, fr: FR, de: DE, nl: NL, it: IT, sv: SV, pl: PL };

export interface PersonName {
  given: string;
  family: string;
  /** How the name is written in full in its culture (family first in Japanese). */
  full: string;
  /** The name in Latin letters without accents, as systems that can't hold them write it. */
  latin: string;
  gender: 'F' | 'M';
}

/** Letters without their accents, for an email address or a system that only holds ASCII. */
export function asciiOf(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .replace(/ß/g, 'ss')
    .replace(/[øØ]/g, 'o')
    .replace(/æ/g, 'ae');
}

/** A person's name drawn from their culture. */
export function personName(r: Rng, culture: Culture): PersonName {
  const gender: 'F' | 'M' = r.chance(0.5) ? 'F' : 'M';
  if (culture === 'ja') {
    const [given, givenLatin] = r.pick(gender === 'F' ? JA_FEMALE : JA_MALE);
    const [family, familyLatin] = r.pick(JA_FAMILY);
    return { given, family, full: `${family} ${given}`, latin: `${givenLatin} ${familyLatin}`, gender };
  }
  const set = SETS[culture];
  const given = r.pick(gender === 'F' ? set.female : set.male);
  const family = r.pick(set.family);
  // Spanish speakers often carry two family names.
  const second = culture === 'es' && r.chance(0.35) ? ` ${r.pick(set.family)}` : '';
  const full = `${given} ${family}${second}`;
  return { given, family: family + second, full, latin: asciiOf(full), gender };
}

/** An email address for a name at a domain (lower case, ASCII, a number when common). */
export function emailOf(r: Rng, name: PersonName, domain: string): string {
  const g = asciiOf(name.given).toLowerCase().replace(/[^a-z]/g, '');
  const f = asciiOf(name.latin.split(' ').slice(-1)[0]!).toLowerCase().replace(/[^a-z]/g, '');
  const style = r.int(5);
  const n = r.chance(0.45) ? String(r.between(1, 99)) : '';
  const local = style === 0 ? `${g}.${f}` : style === 1 ? `${g[0]}${f}` : style === 2 ? `${g}${f}` : style === 3 ? `${f}.${g}` : `${g}_${f}`;
  return `${local}${n}@${domain}`;
}

/** Email domains people use, fictional ones beside the example domains RFC 2606 reserves. */
export const EMAIL_DOMAINS = ['example.com', 'example.net', 'example.org', 'mail.example', 'inbox.example', 'post.example'];

// ------------------------------------------------------------------ businesses

const BUSINESS_HEADS = ['Bright', 'Golden', 'Silver', 'Evergreen', 'Pacific', 'Northern', 'Summit', 'Crescent', 'Pioneer', 'Unity', 'Harmony', 'Keystone', 'Meridian', 'Lakeside', 'Redwood', 'Bluestone', 'Ironbridge', 'Clearwater', 'Highland', 'Westbrook', 'Eastgate', 'Riverbend', 'Sunrise', 'Starling', 'Fairway', 'Granite', 'Copperfield', 'Oakridge', 'Hollow Pine', 'Seabright'];
const SUPPLY_TRADES: Record<string, readonly string[]> = {
  glass: ['Glassworks', 'Glass Industries', 'Crystal'],
  ceramics: ['Ceramics', 'Porcelain', 'Pottery Works'],
  wood: ['Timber', 'Woodcraft', 'Forest Products'],
  metal: ['Metals', 'Metalworks', 'Alloys'],
  textile: ['Textiles', 'Fabrics', 'Mills'],
  electronics: ['Electronics', 'Components', 'Circuits'],
  plastics: ['Plastics', 'Polymers', 'Moulding'],
  packaging: ['Packaging', 'Cartons', 'Paper Products'],
  minerals: ['Minerals', 'Chemicals', 'Materials'],
  finished: ['Trading', 'Manufacturing', 'Industries'],
};
const SUFFIX: Record<string, string> = {
  CN: 'Co., Ltd.', VN: 'JSC', TW: 'Co., Ltd.', IN: 'Pvt. Ltd.', TR: 'A.Ş.', PT: 'Lda.', BR: 'Ltda.', MY: 'Sdn. Bhd.', TH: 'Co., Ltd.', KR: 'Co., Ltd.',
  US: 'Inc.', CA: 'Ltd.', MX: 'S.A. de C.V.', GB: 'Ltd', IE: 'Ltd', DE: 'GmbH', FR: 'SAS', NL: 'B.V.', ES: 'S.L.', IT: 'S.p.A.', SE: 'AB', PL: 'Sp. z o.o.', JP: 'K.K.', AU: 'Pty Ltd', NZ: 'Ltd',
};

/** A supplier's name for its trade and country. */
export function supplierName(r: Rng, trade: string, country: string, place: string): string {
  const head = r.chance(0.3) ? asciiOf(place).split(' ')[0]! : r.pick(BUSINESS_HEADS);
  return `${head} ${r.pick(SUPPLY_TRADES[trade] ?? SUPPLY_TRADES.finished!)} ${SUFFIX[country] ?? 'Ltd.'}`;
}

const ACCOUNT_KINDS = ['Interiors', 'Hotels', 'Property Group', 'Coworking', 'Design Studio', 'Hospitality', 'Living', 'Offices', 'Homes', 'Architects', 'Facilities', 'Restaurants', 'Student Housing', 'Retirement Living', 'Clinics'];

/** A business customer's name. */
export function accountName(r: Rng, country: string, family: () => string): string {
  const style = r.int(3);
  const kind = r.pick(ACCOUNT_KINDS);
  const suffix = SUFFIX[country] ?? 'Ltd.';
  if (style === 0) return `${family()} & ${family()} ${kind}`;
  if (style === 1) return `${r.pick(BUSINESS_HEADS)} ${kind} ${suffix}`;
  return `${family()} ${kind}`;
}

// ------------------------------------------------------------------ products

/** Collections: families of products designed together and bought together. */
export const COLLECTIONS = ['Aurora', 'Fjord', 'Ember', 'Tidewater', 'Meadow', 'Halcyon', 'Juniper', 'Linden', 'Marlow', 'Nimbus', 'Oakhaven', 'Prairie', 'Quarry', 'Riverstone', 'Sable', 'Terrace', 'Umber', 'Verdant', 'Willow', 'Zephyr', 'Alder', 'Birch', 'Cedar', 'Dune', 'Elm', 'Flint', 'Grove', 'Harbor', 'Isle', 'Kestrel', 'Lumen', 'Maple', 'Orchard', 'Pebble', 'Quill', 'Rowan', 'Sorrel', 'Thistle', 'Upland', 'Vale', 'Wren', 'Yarrow', 'Azure', 'Cobalt', 'Indigo', 'Cerulean', 'Larch', 'Moss', 'Nettle', 'Osier', 'Saffron', 'Tamarind', 'Basalt', 'Coral', 'Delta', 'Estuary', 'Fern', 'Glade', 'Heath', 'Ivory'];

export const COLOURS = ['White', 'Black', 'Grey', 'Charcoal', 'Natural', 'Sand', 'Stone', 'Navy', 'Cobalt', 'Smalt Blue', 'Sage', 'Olive', 'Terracotta', 'Rust', 'Mustard', 'Blush', 'Ivory', 'Walnut', 'Oak', 'Brass'];
