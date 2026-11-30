export interface Toy {
  id: string;
  name: string;
  description: string;
  category: string;
  age_min: number;
  age_max: number;
  price: number;
  image_url?: string;
}

/** Sample toy catalog for the (planned) toy-matching flow. Fixed ids make seeding safe to re-run. */
export const toys: Toy[] = [
  {
    id: 'lego-city-fire-station',
    name: 'Fire Station Building Set',
    description: 'Brick building set with a fire station, two fire trucks and minifigure firefighters.',
    category: 'building',
    age_min: 6,
    age_max: 12,
    price: 49.99,
  },
  {
    id: 'duplo-farm',
    name: 'Big Farm Building Set',
    description: 'Large chunky bricks for little hands, with farm animals, a tractor and a barn.',
    category: 'building',
    age_min: 2,
    age_max: 5,
    price: 39.99,
  },
  {
    id: 'magnetic-tiles',
    name: 'Magnetic Building Tiles',
    description: 'Colourful translucent magnetic tiles that snap together into houses, towers and castles.',
    category: 'building',
    age_min: 3,
    age_max: 10,
    price: 34.99,
  },
  {
    id: 'wooden-train-set',
    name: 'Wooden Train Set',
    description: 'Classic wooden railway with curved and straight track, bridges, tunnels and three engines.',
    category: 'vehicles',
    age_min: 3,
    age_max: 8,
    price: 44.99,
  },
  {
    id: 'remote-control-car',
    name: 'Remote Control Monster Truck',
    description: 'Rechargeable off-road truck with big grippy wheels and a 2.4GHz controller.',
    category: 'vehicles',
    age_min: 6,
    age_max: 14,
    price: 39.5,
  },
  {
    id: 'toy-dinosaur-set',
    name: 'Dinosaur Figure Collection',
    description: 'Set of twelve realistic dinosaur figures including a T. rex, triceratops and stegosaurus.',
    category: 'figures',
    age_min: 3,
    age_max: 9,
    price: 19.99,
  },
  {
    id: 'plush-unicorn',
    name: 'Giant Plush Unicorn',
    description: 'Soft and cuddly unicorn with a rainbow mane, about 60cm tall. Machine washable.',
    category: 'soft-toys',
    age_min: 0,
    age_max: 10,
    price: 24.99,
  },
  {
    id: 'teddy-bear',
    name: 'Classic Teddy Bear',
    description: 'Traditional honey-coloured teddy bear with a red bow. Safe for babies.',
    category: 'soft-toys',
    age_min: 0,
    age_max: 6,
    price: 14.99,
  },
  {
    id: 'baby-doll',
    name: 'Baby Doll with Accessories',
    description: 'Soft-bodied baby doll with a bottle, nappy and blanket for caring role play.',
    category: 'dolls',
    age_min: 2,
    age_max: 7,
    price: 22.99,
  },
  {
    id: 'dolls-house',
    name: 'Wooden Dolls House',
    description: 'Three-storey dolls house with furniture and a family of four dolls.',
    category: 'dolls',
    age_min: 3,
    age_max: 9,
    price: 79.99,
  },
  {
    id: 'art-easel',
    name: 'Double-Sided Art Easel',
    description: 'Chalkboard and whiteboard easel with paper roll, paints and storage trays.',
    category: 'arts-crafts',
    age_min: 3,
    age_max: 8,
    price: 42.0,
  },
  {
    id: 'friendship-bracelet-kit',
    name: 'Friendship Bracelet Kit',
    description: 'Beads, charms and thread for making dozens of friendship bracelets.',
    category: 'arts-crafts',
    age_min: 6,
    age_max: 12,
    price: 12.99,
  },
  {
    id: 'science-kit',
    name: 'Junior Science Experiment Kit',
    description: 'Make a volcano, grow crystals and build a simple circuit with safe, child-friendly experiments.',
    category: 'science',
    age_min: 7,
    age_max: 13,
    price: 27.99,
  },
  {
    id: 'telescope',
    name: 'Beginner Telescope',
    description: 'Lightweight tabletop telescope with a moon map for stargazing and exploring space.',
    category: 'science',
    age_min: 8,
    age_max: 15,
    price: 54.99,
  },
  {
    id: 'board-game-family',
    name: 'Family Adventure Board Game',
    description:
      'Cooperative board game for two to six players where everyone works together to escape a haunted island.',
    category: 'games',
    age_min: 7,
    age_max: 99,
    price: 29.99,
  },
  {
    id: 'jigsaw-floor',
    name: 'Giant Floor Jigsaw Puzzle',
    description: '48-piece jigsaw with big pieces, showing a bustling city scene.',
    category: 'games',
    age_min: 3,
    age_max: 6,
    price: 11.99,
  },
  {
    id: 'football',
    name: 'Size 4 Football',
    description: 'Durable football for playing outdoors, ideal for young players.',
    category: 'outdoor',
    age_min: 5,
    age_max: 12,
    price: 13.5,
  },
  {
    id: 'balance-bike',
    name: 'Balance Bike',
    description: 'Lightweight pedal-free bike with adjustable seat that helps toddlers learn to balance.',
    category: 'outdoor',
    age_min: 2,
    age_max: 5,
    price: 59.99,
  },
  {
    id: 'kids-keyboard',
    name: 'Beginner Electronic Keyboard',
    description: '37-key keyboard with built-in songs, demo tunes and a learn-to-play light guide.',
    category: 'music',
    age_min: 5,
    age_max: 12,
    price: 36.99,
  },
  {
    id: 'toy-kitchen',
    name: 'Play Kitchen Set',
    description: 'Wooden play kitchen with hob, oven, sink and pretend pots, pans and food.',
    category: 'pretend-play',
    age_min: 3,
    age_max: 8,
    price: 69.99,
  },
];

/** Builds the bulk `index` operations: an action line then the document, per toy. */
export function toBulkOperations(index: string, list: Toy[] = toys) {
  return list.flatMap(({ id, ...doc }) => [{ index: { _index: index, _id: id } }, doc]);
}

interface BulkItem {
  index?: {
    _id?: string | null;
    error?: { reason?: string | null; caused_by?: { reason?: string | null } | null };
  };
}

/** Returns one `{ id, reason }` per bulk item that failed, preferring the root cause. */
export function bulkFailures(items: BulkItem[]) {
  return items
    .filter((item) => item.index?.error)
    .map((item) => ({
      id: item.index!._id ?? 'unknown',
      reason: item.index!.error!.caused_by?.reason ?? item.index!.error!.reason ?? 'unknown error',
    }));
}
