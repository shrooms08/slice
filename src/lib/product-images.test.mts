import { test } from "node:test";
import assert from "node:assert/strict";
import { entryProblems, productImageFor, type ProductImage } from "./product-images.ts";

const complete: ProductImage = {
  itemId: "netflix",
  file: "netflix.jpg",
  alt: "A television on a living room wall",
  sourceUrl: "https://unsplash.com/photos/example",
  author: "Jane Doe",
  licence: "Unsplash License",
  licenceUrl: "https://unsplash.com/license",
  credit: "Photo by Jane Doe on Unsplash",
};

test("a complete entry shows its photo", () => {
  assert.deepEqual(productImageFor("netflix", [complete]), complete);
  assert.deepEqual(entryProblems(complete), []);
});

test("an incomplete entry falls back to the dotted object", () => {
  for (const key of ["file", "alt", "sourceUrl", "author", "licence", "licenceUrl", "credit"] as const) {
    const entry = { ...complete, [key]: "" };
    assert.equal(productImageFor("netflix", [entry]), null, `empty ${key}`);
  }
  const noAuthor: Partial<ProductImage> = { ...complete };
  delete noAuthor.author;
  assert.equal(productImageFor("netflix", [noAuthor]), null);
  // No entry at all.
  assert.equal(productImageFor("apple", [complete]), null);
});

test("a disallowed source or licence falls back too", () => {
  assert.equal(productImageFor("netflix", [{ ...complete, licence: "CC BY-NC 4.0" }]), null);
  assert.equal(productImageFor("netflix", [{ ...complete, licence: "All rights reserved" }]), null);
  assert.equal(productImageFor("netflix", [{ ...complete, sourceUrl: "https://example.com/photo" }]), null);
  assert.equal(productImageFor("netflix", [{ ...complete, file: "tv.jpg" }]), null);
});
