/**
 * FICTIONAL name parts. Combinations are random and do not represent real athletes.
 * Leagues and clubs are invented placeholders until a licensed data provider is connected.
 */
export const FIRST_NAMES = [
  'Arda', 'Emir', 'Kaan', 'Deniz', 'Baran', 'Tuna', 'Ozan', 'Mert', 'Efe', 'Yiğit', 'Liam', 'Noah', 'Mateo', 'Lucas',
  'Hugo', 'Elias', 'Luca', 'Nico', 'Theo', 'Rafael', 'Tomas', 'Iker', 'Joel', 'Malik', 'Kofi', 'Idris', 'Amadou',
  'Yusuf', 'Rami', 'Karim', 'Andrei', 'Milan', 'Pavel', 'Jonas', 'Sven', 'Anders', 'Kenji', 'Ren', 'Diego', 'Bruno',
  'Caio', 'Thiago', 'Enzo', 'Marco', 'Dario', 'Ilan', 'Oren', 'Callum', 'Rhys', 'Finn', 'Jalen', 'Darius', 'Tyrese',
  'Marcus', 'Andre', 'Jamal', 'Devin', 'Isaiah', 'Quentin', 'Bastien',
] as const;

export const LAST_NAMES = [
  'Yalçınkaya', 'Demirtaş', 'Karadeniz', 'Aksoylu', 'Toprakçı', 'Evrenoğlu', 'Sarıgül', 'Tekinalp', 'Varlıoğlu',
  'Moreau', 'Delacroix', 'Ferrandi', 'Bellucci', 'Castellano', 'Valcárcel', 'Ortízar', 'Brandvik', 'Holmqvist',
  'Weissberg', 'Lindqvist', 'Novakov', 'Petrescu', 'Dragović', 'Kovalenko', 'Mbaye', 'Okonkwo', 'Diallow', 'Asante',
  'Haddadi', 'Benali', 'Takamura', 'Hoshino', 'Albarado', 'Quintela', 'Silvano', 'Ferraz', 'Montesar', 'Okafor',
  'Ashworth', 'Pembrooke', 'Whitlock', 'Calloway', 'Redmond', 'Hargrove', 'Thornbury', 'Vanterpool', 'Kingsley',
  'Brookfield', 'Strand', 'Varga', 'Rossetti', 'Aldana', 'Kaplanoğlu', 'Durmazer', 'Ilgaz', 'Oyelaran',
] as const;

export const NATIONS = [
  'Türkiye', 'Brazil', 'Argentina', 'France', 'Spain', 'Italy', 'Germany', 'England', 'Portugal', 'Netherlands',
  'Belgium', 'Croatia', 'Serbia', 'Nigeria', 'Senegal', 'Ghana', 'Morocco', 'Japan', 'USA', 'Canada', 'Greece',
  'Lithuania', 'Slovenia', 'Australia',
] as const;

/** Invented leagues & clubs. `(Örnek)` makes the placeholder status explicit in the UI. */
export const FOOTBALL_LEAGUES: Record<string, string[]> = {
  'Bosphorus League (Örnek)': ['Galata Anchors', 'Kadıköy Wolves', 'Anka Spor', 'Ege Dalgaları', 'Trabzon Fırtına SK', 'Başkent Kartalları'],
  'Albion League (Örnek)': ['Harbor City FC', 'Northgate United', 'Ironbridge Town', 'Riverside Rovers'],
  'Iberia League (Örnek)': ['CD Sol Naciente', 'Atlético Puerto Alto', 'Real Montaña', 'UD Brisa'],
  'Lombardy League (Örnek)': ['AC Lago Nero', 'Unione Torre', 'Sporting Valle'],
  'Rhine League (Örnek)': ['FC Rheinwald', 'SV Nordlicht', 'Borussia Eisental'],
  'Gallia League (Örnek)': ['Olympique Littoral', 'AS Montclair', 'Racing Vallon'],
};

export const BASKETBALL_LEAGUES: Record<string, string[]> = {
  'Continental Hoops League (Örnek)': ['Bay City Comets', 'Desert Mirage', 'Lakeshore Lynx', 'Mountain Thunder', 'Capital Monarchs', 'Gulf Coast Surge'],
  'Euro Hoops League (Örnek)': ['KK Danube Stars', 'BC Baltic Storm', 'Olympia Aegean', 'Iberia Basket Club'],
  'Anatolia Hoops League (Örnek)': ['Boğaziçi Basket', 'Ankara Yıldızları', 'İzmir Körfez BK', 'Kapadokya Kanatları'],
};

export const KIT_COLORS = ['#e63946', '#1d4ed8', '#16a34a', '#f59e0b', '#7c3aed', '#0ea5e9', '#111827', '#db2777', '#f97316', '#14b8a6', '#facc15', '#64748b'];
