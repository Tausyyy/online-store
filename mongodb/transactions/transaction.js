import {
  MongoClient,
  MongoError,
  ObjectId,
  Int32
} from 'mongodb';

const URI =
  process.env.MONGODB_URI ??
  'mongodb://localhost:27017,localhost:27018,localhost:27019/online_store?replicaSet=rs0';

const DB_NAME = process.env.MONGODB_DB ?? 'online_store';

const QUESTIONS = 'product_questions';
const EVENTS = 'product_question_events';


function makeQuestion() {
  const now = new Date();

  return {
    _id: new ObjectId(),
    productId: '1',
    customerId: '1',
    question: 'Можно ли заказать этот товар в другом цвете?',
    status: 'pending',
    schemaVersion: new Int32(1),
    createdAt: now,
    updatedAt: now
  };
}

function makeEvent(questionId) {
  return {
    _id: new ObjectId(),
    questionId,
    eventType: 'question_created',
    createdAt: new Date()
  };
}


class SimulatedTransientError extends MongoError {
  constructor() {
    super('Искусственная временная ошибка для демонстрации retry');
    this.addErrorLabel('TransientTransactionError');
  }
}

async function main() {
  const client = new MongoClient(URI);
  
  try {
    await client.connect();

    const db = client.db(DB_NAME);
    const questions = db.collection(QUESTIONS);
    const events = db.collection(EVENTS);

    const questionsExists = await db
      .listCollections({ name: QUESTIONS }, { nameOnly: true })
      .hasNext();

    if (!questionsExists) {
      throw new Error(
        'Коллекция product_questions не найдена. ' +
        'Сначала запустите mongodb/operations/validation.js'
      );
    }

    const eventsExists = await db
      .listCollections({ name: EVENTS }, { nameOnly: true })
      .hasNext();

    if (!eventsExists) {
      await db.createCollection(EVENTS);
      console.log('[OK] Создана коллекция product_question_events');
    }

    
    await events.createIndex(
      { questionId: 1, eventType: 1 },
      { unique: true, name: 'uniq_question_event' }
    );

    console.log('\n========== 1. COMMIT ==========');

    const commitSession = client.startSession();
    const committedQuestion = makeQuestion();
    const committedEvent = makeEvent(committedQuestion._id);

    try {
      commitSession.startTransaction({
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary'
      });

      await questions.insertOne(
        committedQuestion,
        { session: commitSession }
      );

      await events.insertOne(
        committedEvent,
        { session: commitSession }
      );

      await commitSession.commitTransaction();

      const questionSaved = await questions.findOne({
        _id: committedQuestion._id
      });

      const eventSaved = await events.findOne({
        _id: committedEvent._id
      });

      if (!questionSaved || !eventSaved) {
        throw new Error('COMMIT: не найдены обе сохранённые записи');
      }

      console.log('[OK] Вопрос и событие сохранены');
      console.log('Question ID:', committedQuestion._id.toString());
      console.log('Event ID:', committedEvent._id.toString());
    } catch (error) {
      if (commitSession.inTransaction()) {
        await commitSession.abortTransaction();
      }
      throw error;
    } finally {
      await commitSession.endSession();
    }

    console.log('\n========== 2. ROLLBACK ==========');

    const rollbackSession = client.startSession();
    const rollbackQuestion = makeQuestion();
    const rollbackEvent = makeEvent(rollbackQuestion._id);

    try {
      rollbackSession.startTransaction({
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        readPreference: 'primary'
      });

      await questions.insertOne(
        rollbackQuestion,
        { session: rollbackSession }
      );

      await events.insertOne(
        rollbackEvent,
        { session: rollbackSession }
      );

      
      throw new Error('Искусственная ошибка для проверки отката');
    } catch (error) {
      if (rollbackSession.inTransaction()) {
        await rollbackSession.abortTransaction();
      }

      console.log('[OK] Получена ожидаемая ошибка:', error.message);
    } finally {
      await rollbackSession.endSession();
    }

    const rollbackQuestionExists = await questions.findOne({
      _id: rollbackQuestion._id
    });

    const rollbackEventExists = await events.findOne({
      _id: rollbackEvent._id
    });

    if (rollbackQuestionExists || rollbackEventExists) {
      throw new Error('ROLLBACK не удался: обнаружены отменённые записи');
    }

    console.log('[OK] Обе записи отсутствуют после ROLLBACK');

    console.log('\n========== 3. RETRY ==========');

    const retrySession = client.startSession();
    const retryQuestion = makeQuestion();
    const retryEvent = makeEvent(retryQuestion._id);

    let callbackAttempts = 0;

    try {
      await retrySession.withTransaction(
        async () => {
          callbackAttempts++;

          await questions.insertOne(
            retryQuestion,
            { session: retrySession }
          );

          await events.insertOne(
            retryEvent,
            { session: retrySession }
          );

          
          if (callbackAttempts === 1) {
            console.log('[INFO] Имитация TransientTransactionError');
            throw new SimulatedTransientError();
          }

          console.log('[INFO] Повторная попытка выполняется');
        },
        {
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' },
          readPreference: 'primary'
        }
      );

      const retryQuestionExists = await questions.findOne({
        _id: retryQuestion._id
      });

      const retryEventExists = await events.findOne({
        _id: retryEvent._id
      });

      if (!retryQuestionExists || !retryEventExists) {
        throw new Error('RETRY: не найдены обе сохранённые записи');
      }

      if (callbackAttempts < 2) {
        throw new Error('RETRY: повторная попытка не была выполнена');
      }

      console.log('[OK] Транзакция завершена после повторной попытки');
      console.log('Количество попыток:', callbackAttempts);
    } finally {
      await retrySession.endSession();
    }

    console.log('\n========== ИТОГ ==========');
    console.log('[OK] COMMIT — успешно');
    console.log('[OK] ROLLBACK — успешно');
    console.log('[OK] RETRY — успешно');
  } finally {
    await client.close();
  }
}

main().catch(error => {
  console.error('\n[ERROR]', error);
  process.exitCode = 1;
});
