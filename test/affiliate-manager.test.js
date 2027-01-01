'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { matchProducts, isSafeHttpsUrl } = require('../bot/affiliate-manager');

test('matches approved products by anime and genre metadata', () => {
  const products = [
    { id: 'a', title: 'Naruto Figure', category: 'Collectibles', keywords: ['Naruto', 'figure'], product_url: 'https://shop.example/naruto', active: true, approved: true },
    { id: 'b', title: 'Kitchen Mug', category: 'Home', keywords: ['mug'], product_url: 'https://shop.example/mug', active: true, approved: true },
    { id: 'c', title: 'Naruto Shirt', category: 'Clothing', keywords: ['Naruto'], product_url: 'https://shop.example/shirt', active: true, approved: false }
  ];
  assert.deepEqual(matchProducts(products, 'Naruto Shippuden Action', 3).map(x => x.id), ['a']);
});

test('never matches unapproved or non-HTTPS product links', () => {
  const products = [
    { id: 'a', title: 'Bleach Figure', keywords: ['Bleach'], product_url: 'http://shop.example/a', active: true, approved: true },
    { id: 'b', title: 'Bleach Poster', keywords: ['Bleach'], product_url: 'https://shop.example/b', active: true, approved: false }
  ];
  assert.equal(matchProducts(products, 'Bleach').length, 0);
});

test('accepts only public HTTPS URLs without embedded credentials', () => {
  assert.equal(isSafeHttpsUrl('https://shop.example/item'), true);
  assert.equal(isSafeHttpsUrl('http://shop.example/item'), false);
  assert.equal(isSafeHttpsUrl('https://user:pass@shop.example/item'), false);
  assert.equal(isSafeHttpsUrl('https://localhost/item'), false);
});
