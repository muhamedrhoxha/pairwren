import type * as B from './book';

/** Where an account is kept: the phone's database, or the memory for the demo. */
export type Store = {
  load: (id: string) => Promise<B.Book>;
  create: (title: string, people: B.NewPerson[], currency?: string) => Promise<string>;
  add: (id: string, p: B.Person, d: B.Draft) => Promise<unknown>;
  update: (id: string, p: B.Person, e: B.Entry, d: B.Draft) => Promise<unknown>;
  remove: (id: string, p: B.Person, e: B.Entry) => Promise<unknown>;
  addPerson: (book: B.Book, name: string) => Promise<unknown>;
  setCurrency: (book: B.Book, code: string) => Promise<unknown>;
};
