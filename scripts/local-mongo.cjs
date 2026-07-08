const path = require('node:path');
const { MongoMemoryServer } = require('mongodb-memory-server');

async function main() {
  const mongod = await MongoMemoryServer.create({
    instance: {
      port: Number(process.env.LOCAL_MONGO_PORT || 27017),
      dbPath: path.resolve('.local/mongo-data'),
      storageEngine: 'wiredTiger',
    },
    binary: { version: process.env.LOCAL_MONGO_VERSION || '7.0.14' },
  });

  console.log(`LOCAL_MONGO_URI=${mongod.getUri()}`);

  const stop = async () => {
    await mongod.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
