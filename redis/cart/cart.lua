
local hashKey = KEYS[1]
local sortedSetKey = KEYS[2]

local incomingRevision = tonumber(ARGV[1])
local customerId = ARGV[2]
local createdAt = ARGV[3]
local expiresAt = tonumber(ARGV[4])
local now = tonumber(ARGV[5])
local items = cjson.decode(ARGV[6])

local currentRevision = redis.call('HGET', hashKey, 'rev')

if currentRevision and tonumber(currentRevision) > incomingRevision then
    return 0
end

if expiresAt <= now then
    redis.call('DEL', hashKey, sortedSetKey)
    return -1
end

redis.call('DEL', hashKey, sortedSetKey)

redis.call(
    'HSET',
    hashKey,
    'customerId', customerId,
    'rev', incomingRevision,
    'createdAt', createdAt,
    'expiresAt', expiresAt
)

for _, item in ipairs(items) do
    local skuId = tostring(item.skuId)
    local quantity = tonumber(item.quantity)

    redis.call(
        'HSET',
        hashKey,
        'item:' .. skuId,
        cjson.encode(item)
    )

    redis.call(
        'ZADD',
        sortedSetKey,
        quantity,
        skuId
    )
end

redis.call('PEXPIREAT', hashKey, expiresAt)

if redis.call('EXISTS', sortedSetKey) == 1 then
    redis.call('PEXPIREAT', sortedSetKey, expiresAt)
end

return 1
