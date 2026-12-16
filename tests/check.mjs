import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const mode = process.argv[2] ?? 'all'
assert.ok(['all', 'http', 'load'].includes(mode))
const base = mode === 'load' ? 'http://api:3000/api' : 'http://127.0.0.1:3000/api'
const report = '/reports/product-sales'
const cart = '/customers/1/carts/1'
const item = cart + '/items/2'
const samples = {}
let measuring = false

async function api(path, method = 'GET', quantity, status = 200) {
  const start = performance.now()
  const response = await fetch(base + path, {
    method,
    signal: AbortSignal.timeout(5000),
    headers: quantity === undefined ? {} : { 'Content-Type': 'application/json' },
    body: quantity === undefined ? undefined : JSON.stringify({ quantity })
  })
  const body = await response.json()
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(body))
  assert.equal(body.success, status === 200)
  if (path === report) {
    assert.ok(body.data.rows.length > 0)
    if (!measuring) return body
    const times = samples[body.source] ??= []
    times.push(performance.now() - start)
  }
  return body
}

async function cycle() {
  await api(report + '/cache', 'DELETE')
  const cold = await api(report)
  assert.equal(cold.source, 'miss')
  const warm = await api(report)
  assert.equal(warm.source, 'hit')
  assert.deepEqual(warm.data, cold.data)
  return warm.data.rows
}

async function http() {
  await api('/health')
  for (const path of ['/products', '/categories']) assert.ok((await api(path)).data.length)
  assert.equal((await api(item, 'POST', 0, 400)).error.code, 'VALIDATION_ERROR')
  assert.equal((await api('/customers/2/carts/1', 'GET', undefined, 404)).error.code, 'CART_NOT_FOUND')
  assert.equal((await api(cart + '/items/4', 'POST', 1, 400)).error.code, 'SKU_NOT_AVAILABLE')
  const quantity = body => body.data.cart.items.find(i => i.skuId === 2)?.quantity
  const original = quantity(await api(cart))
  try {
    assert.equal(quantity(await api(item, 'POST', 2)), (original ?? 0) + 2)
    assert.equal(quantity(await api(item, 'PUT', 3)), 3)
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => api(item, 'POST', 1)))
    for (const result of results) assert.equal(result.status, 'fulfilled', String(result.reason))
    const current = await api(cart)
    assert.equal(quantity(current), 8)
    assert.equal(current.data.source, 'redis')
    await api(item, 'DELETE')
    assert.equal(quantity(await api(cart)), undefined)
  } finally {
    if (original !== undefined) await api(item, 'PUT', original)
    else if (quantity(await api(cart)) !== undefined) await api(item, 'DELETE')
  }
  await cycle()
  console.log('PASS HTTP, validation, cart, concurrent updates, cache')
}

function compose(...args) {
  const file = fileURLToPath(new URL('../infrastructure/compose.yaml', import.meta.url))
  return execFileSync('docker', ['compose', '-f', file, ...args], { encoding: 'utf8', timeout: 60000 }).trim()
}

function redis(...args) {
  return compose('exec', '-T', 'redis', 'env', 'REDISCLI_AUTH=lab8local', 'redis-cli', '--user', 'store', '--raw', ...args)
}

async function eventually(fn) {
  for (let i = 0; i < 40; i++) {
    try {
      return await fn()
    } catch (error) {
      if (i === 39) throw error
      await sleep(500)
    }
  }
}

async function failure() {
  assert.match(redis('GET', 'outside'), /NOPERM/)
  assert.match(redis('CONFIG', 'GET', 'appendonly'), /NOPERM/)
  const keys = ['data', 'items'].map(s => 'store:v1:cart:{1}:' + s)
  const before = (await api(cart)).data.cart
  for (const key of keys) assert.ok(Number(redis('TTL', key)) > 0)
  assert.equal(redis('DEL', ...keys), '2')
  const restored = (await api(cart)).data
  assert.equal(restored.source, 'postgres')
  assert.deepEqual(restored.cart, before)
  assert.equal((await api(cart)).data.source, 'redis')
  const rows = await cycle()
  const token = randomUUID()
  const marker = 'store:v1:sales:{top20}:probe:' + token
  assert.equal(redis('SET', marker, token, 'EX', '300'), 'OK')
  await sleep(1200)
  const start = performance.now()
  try {
    compose('stop', 'redis')
    await api('/health')
    assert.ok((await api('/products')).data.length)
    measuring = true
    const fallback = await api(report)
    measuring = false
    assert.equal(fallback.source, 'bypass')
    assert.deepEqual(fallback.data.rows, rows)
    console.log('PASS Redis offline, PostgreSQL and MongoDB available')
  } finally {
    compose('start', 'redis')
  }
  await eventually(() => assert.equal(redis('PING'), 'PONG'))
  assert.equal(redis('GET', marker), token)
  redis('DEL', marker)
  await eventually(async () => assert.equal((await api(report)).source, 'hit'))
  assert.deepEqual(await cycle(), rows)
  console.log('PASS ACL, TTL, cart restore, AOF, reconnect, full cycle ms', Math.round(performance.now() - start))
}

if (mode === 'load') {
  await cycle()
  measuring = true
  const start = performance.now()
  await Promise.all(Array.from({ length: 10 }, async () => {
    for (let i = 0; i < 100; i++) assert.equal((await api(report)).source, 'hit')
  }))
  console.log('requests/s', Math.round(1000000 / (performance.now() - start)))
} else {
  await http()
  if (mode === 'all') {
    measuring = true
    for (let i = 0; i < 10; i++) {
      await cycle()
      for (let j = 0; j < 8; j++) assert.equal((await api(report)).source, 'hit')
    }
    measuring = false
    await failure()
  }
}
for (const [source, times] of Object.entries(samples)) {
  times.sort((a, b) => a - b)
  const mean = times.reduce((a, b) => a + b) / times.length
  console.log(source, 'n', times.length, 'mean ms', mean.toFixed(3), 'p95 ms', times[Math.ceil(times.length * 0.95) - 1].toFixed(3))
}
