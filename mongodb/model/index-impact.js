import { MongoClient } from 'mongodb';
import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import path from 'node:path';

const URI = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017';
const DB_NAME = process.env.MONGODB_DB ?? 'online_store_lab6';

const WRITE_ROUNDS = 5;
const WRITE_DOCS = 25000;
const STORAGE_DOCS = 100000;

const INDEX_NAME = 'impact_test_index';
const INDEX = {
  productId: 1,
  status: 1,
  createdAt: -1
};

const client = new MongoClient(URI);

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function makeDocuments(count, prefix) {
  return Array.from({ length: count }, (_, i) => ({
    _id: `${prefix}_${i}`,
    productId: i % 1000,
    customerId: i % 10000,
    status: ['published', 'pending', 'rejected'][i % 3],
    createdAt: new Date(
      Date.UTC(2026, 0, 1) + (i % 365) * 86400000
    ),
    text: `Test document ${i}. `.repeat(12)
  }));
}

async function recreateCollection(db, name, withIndex) {
  await db.collection(name).drop().catch(() => {});
  await db.createCollection(name);

  const collection = db.collection(name);

  if (withIndex) {
    await collection.createIndex(INDEX, {
      name: INDEX_NAME
    });
  }

  return collection;
}

async function measureInsert(db, name, docs, withIndex) {
  const collection = await recreateCollection(db, name, withIndex);

  const start = performance.now();

  await collection.insertMany(docs, {
    ordered: false
  });

  return performance.now() - start;
}

async function getCollectionStats(db, name) {
  const stats = await db.command({
    collStats: name,
    scale: 1
  });

  const indexes = await db.collection(name).indexes();

  return {
    count: stats.count,
    logicalDataSizeBytes: stats.size,
    storageSizeBytes: stats.storageSize,
    totalIndexSizeBytes: stats.totalIndexSize,
    allocatedTotalBytes:
      (stats.storageSize ?? 0) + (stats.totalIndexSize ?? 0),
    indexSizes: stats.indexSizes,
    indexes: indexes.map(index => ({
      name: index.name,
      key: index.key
    })),
    wiredTiger: stats.wiredTiger ?? null
  };
}

async function main() {
  await client.connect();

  const db = client.db(DB_NAME);

  console.log(`База данных: ${DB_NAME}`);
  console.log('Эксперимент с дополнительным индексом');
  console.log(`Записей в одном тесте: ${WRITE_DOCS}`);
  console.log(`Количество тестов записи: ${WRITE_ROUNDS}`);
  console.log(`Документов для измерения размера: ${STORAGE_DOCS}`);
  console.log('');

  // Часть 1. Измеряем скорость вставки.
  const withoutIndexTimes = [];
  const withIndexTimes = [];

  for (let round = 1; round <= WRITE_ROUNDS; round++) {
    const docs = makeDocuments(
      WRITE_DOCS,
      `write_${round}`
    );

    let withoutTime;
    let withTime;

    // Меняем порядок, чтобы уменьшить влияние порядка запусков.
    if (round % 2 === 1) {
      withoutTime = await measureInsert(
        db,
        `impact_write_without_${round}`,
        docs,
        false
      );

      withTime = await measureInsert(
        db,
        `impact_write_with_${round}`,
        docs,
        true
      );
    } else {
      withTime = await measureInsert(
        db,
        `impact_write_with_${round}`,
        docs,
        true
      );

      withoutTime = await measureInsert(
        db,
        `impact_write_without_${round}`,
        docs,
        false
      );
    }

    withoutIndexTimes.push(Number(withoutTime.toFixed(2)));
    withIndexTimes.push(Number(withTime.toFixed(2)));

    console.log(`Запуск ${round}/${WRITE_ROUNDS}`);
    console.log(`  Без индекса: ${withoutTime.toFixed(2)} ms`);
    console.log(`  С индексом:  ${withTime.toFixed(2)} ms`);
  }

  const medianWithout = median(withoutIndexTimes);
  const medianWith = median(withIndexTimes);

  const writeChangePercent =
    ((medianWith - medianWithout) / medianWithout) * 100;

  console.log('\nМедианное время вставки:');
  console.log(`Без индекса: ${medianWithout.toFixed(2)} ms`);
  console.log(`С индексом:  ${medianWith.toFixed(2)} ms`);
  console.log(
    `Изменение времени записи: ${writeChangePercent.toFixed(2)}%`
  );

  // Часть 2. Сравниваем занимаемое место.
  console.log('\nИзмерение размера хранения...');

  const storageDocs = makeDocuments(
    STORAGE_DOCS,
    'storage'
  );

  const withoutName = 'impact_storage_without_index';
  const withName = 'impact_storage_with_index';

  const withoutCollection = await recreateCollection(
    db,
    withoutName,
    false
  );

  const withCollection = await recreateCollection(
    db,
    withName,
    true
  );

  await withoutCollection.insertMany(storageDocs, {
    ordered: false
  });

  await withCollection.insertMany(storageDocs, {
    ordered: false
  });

  await client.db('admin').command({
    fsync: 1
  });


  const withoutStats = await getCollectionStats(db, withoutName);
  const withStats = await getCollectionStats(db, withName);

  const extraIndexBytes =
    withStats.totalIndexSizeBytes -
    withoutStats.totalIndexSizeBytes;

  const storageChangePercent =
    ((withStats.allocatedTotalBytes -
      withoutStats.allocatedTotalBytes) /
      withoutStats.allocatedTotalBytes) * 100;

  const extraIndexPercent =
    (extraIndexBytes / withoutStats.allocatedTotalBytes) * 100;

  console.log('\nРазмер без дополнительного индекса:');
  console.log(JSON.stringify(withoutStats, null, 2));

  console.log('\nРазмер с дополнительным индексом:');
  console.log(JSON.stringify(withStats, null, 2));

  console.log('\nИзменение размера:');
  console.log(`Дополнительный индекс: ${extraIndexBytes} bytes`);
  console.log(
    `Рост общего занимаемого места: ${storageChangePercent.toFixed(2)}%`
  );
  console.log(
    `Размер дополнительного индекса относительно исходного размера: ${extraIndexPercent.toFixed(2)}%`
  );

  const result = {
    database: DB_NAME,
    index: {
      name: INDEX_NAME,
      key: INDEX
    },
    writeBenchmark: {
      documentsPerRound: WRITE_DOCS,
      rounds: WRITE_ROUNDS,
      withoutIndexMs: withoutIndexTimes,
      withIndexMs: withIndexTimes,
      medianWithoutIndexMs: medianWithout,
      medianWithIndexMs: medianWith,
      changePercent: Number(writeChangePercent.toFixed(2))
    },
    storageBenchmark: {
      documents: STORAGE_DOCS,
      withoutIndex: withoutStats,
      withIndex: withStats,
      additionalIndexBytes: extraIndexBytes,
      totalAllocatedGrowthPercent:
        Number(storageChangePercent.toFixed(2)),
      additionalIndexPercentOfBaseline:
        Number(extraIndexPercent.toFixed(2))
    },
    note:
      'storageSize and totalIndexSize are physical allocation statistics; logicalDataSizeBytes is the logical document data size.'
  };

  const outputPath = path.join(
    'results',
    'index-impact.json'
  );

  fs.mkdirSync('results', { recursive: true });

  fs.writeFileSync(
    outputPath,
    JSON.stringify(result, null, 2)
  );

  // Удаляем временные коллекции после сохранения результатов.
  for (let round = 1; round <= WRITE_ROUNDS; round++) {
    await db.collection(`impact_write_without_${round}`).drop();
    await db.collection(`impact_write_with_${round}`).drop();
  }

  await db.collection(withoutName).drop();
  await db.collection(withName).drop();

  console.log(`\nРезультаты сохранены: ${outputPath}`);
  console.log('Временные коллекции удалены.');
}

main()
  .catch(error => {
    console.error('Ошибка эксперимента:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await client.close();
  });