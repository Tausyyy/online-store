import { MongoClient } from 'mongodb';
import assert from 'node:assert/strict';

const URI = process.env.MONGODB_URI ??
  'mongodb://localhost:27017,localhost:27018,localhost:27019/online_store?replicaSet=rs0';
const DB = process.env.MONGODB_DB ?? 'online_store';
const NAME = 'analytics_category_hierarchy';
// Три категории из data/data.sql (Футболки, Худи, Джинсы) + учебные родительские категории.
const categories = [
  { _id: 'clothing', name: 'Одежда', parentId: null },
  { _id: 'tops', name: 'Верх и трикотаж', parentId: 'clothing' },
  { _id: 'bottoms', name: 'Брюки и джинсы', parentId: 'clothing' },
  { _id: 'tshirts', name: 'Футболки', parentId: 'tops' },
  { _id: 'hoodies', name: 'Худи', parentId: 'tops' },
  { _id: 'jeans', name: 'Джинсы', parentId: 'bottoms' }
];

async function main() {
  const client = new MongoClient(URI);
  try {
    await client.connect();
    const collection = client.db(DB).collection(NAME);
    await collection.bulkWrite(categories.map(document => ({
      replaceOne: { filter: { _id: document._id }, replacement: document, upsert: true }
    })));
    await collection.createIndex({ parentId: 1 });
    const rows = await collection.aggregate([
      { $match: { _id: 'clothing' } },
      { $graphLookup: {
        from: NAME, startWith: '$_id', connectFromField: '_id',
        connectToField: 'parentId', as: 'descendants', depthField: 'depth'
      } },
      { $unwind: '$descendants' },
      { $project: { _id: 0, root: '$name', id: '$descendants._id', category: '$descendants.name',
        parentId: '$descendants.parentId', level: { $add: ['$descendants.depth', 1] } } },
      { $sort: { level: 1, id: 1 } }
    ]).toArray();
    console.table(rows);
    assert.deepEqual(rows.map(row => [row.id, row.level]), [
      ['bottoms', 1], ['tops', 1], ['hoodies', 2], ['jeans', 2], ['tshirts', 2]
    ]);
    console.log('[PASS] $graphLookup: найдены все пять потомков на двух уровнях');
  } finally { await client.close(); }
}
main().catch(error => { console.error('[FAIL]', error); process.exitCode = 1; });
