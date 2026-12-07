const config = {
	_id: 'rs0',
	members: [
		{ _id: 0, host: 'host.docker.internal:27017', priority: 2 },
		{ _id: 1, host: 'host.docker.internal:27018', priority: 1 },
		{ _id: 2, host: 'host.docker.internal:27019', priority: 1 }
	]
}

let initialized = false
try {
	const status = rs.status()
	initialized = status.ok === 1
} catch (error) {}

if (!initialized) {
	print('Инициализация Replica Set rs0...')
	const result = rs.initiate(config)
	console.log(JSON.stringify(result, null, 2))
} else {
	print(
		'Replica Set rs0 уже инициализирован; повторная инициализация не требуется.'
	)
}

let elected = false
for (let attempt = 0; attempt < 60; attempt++) {
	try {
		const hello = db.hello()
		if (hello.setName === 'rs0' && hello.isWritablePrimary) {
			elected = true
			break
		}
	} catch (error) {}
	sleep(1000)
}

if (!elected) {
	throw new Error(
		'За 60 секунд не удалось дождаться выбора Primary. Проверьте docker compose logs.'
	)
}

print('Primary выбран. Состояние Replica Set:')
console.log(JSON.stringify(rs.status(), null, 2))
