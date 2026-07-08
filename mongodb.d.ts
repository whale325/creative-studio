// mongodb@3.7 has no bundled types. Minimal shim covering what we use.
declare module 'mongodb' {
  export class MongoClient {
    constructor(uri: string, options?: any);
    connect(): Promise<MongoClient>;
    close(force?: boolean): Promise<void>;
    db(name: string): Db;
  }
  export class Db {
    collection<T = any>(name: string): Collection<T>;
    admin(): { ping(): Promise<any> };
    command(cmd: any): Promise<any>;
    listCollections(filter?: any): { toArray(): Promise<any[]> };
    dropCollection(name: string): Promise<boolean>;
  }
  export class Collection<T = any> {
    insertOne(doc: T): Promise<{ insertedId: ObjectId; ops: T[] }>;
    find(filter?: any): Cursor<T>;
    findOne(filter?: any): Promise<T | null>;
    findOneAndUpdate(filter: any, update: any, options?: any): Promise<{ value: T | null }>;
    updateOne(filter: any, update: any, options?: any): Promise<{ matchedCount: number; modifiedCount: number; upsertedId?: ObjectId }>;
    updateMany(filter: any, update: any, options?: any): Promise<{ matchedCount: number; modifiedCount: number }>;
    deleteOne(filter: any): Promise<{ deletedCount: number }>;
    deleteMany(filter: any): Promise<{ deletedCount: number }>;
    countDocuments(filter?: any): Promise<number>;
    distinct(field: string, filter?: any): Promise<any[]>;
    createIndex(keys: any, options?: any): Promise<string>;
    aggregate<R = any>(pipeline: any[]): Cursor<R>;
  }
  export class Cursor<T = any> {
    sort(spec: any): this;
    skip(n: number): this;
    limit(n: number): this;
    toArray(): Promise<T[]>;
  }
  export class ObjectId {
    constructor(id?: string);
    toString(): string;
  }
}
