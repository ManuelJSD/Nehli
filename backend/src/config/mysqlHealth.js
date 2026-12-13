function createMySqlHealth(check, timeoutMs = 2000) {
    let pending;
    return function mysqlHealth() {
        if (!pending) {
            pending = Promise.resolve().then(check).then(() => true, () => false)
                .finally(() => { pending = undefined; });
        }

        // Bound each HTTP response without spawning parallel MySQL probes when a query stalls.
        const current = pending;
        return new Promise(resolve => {
            const timeout = setTimeout(() => resolve(false), timeoutMs);
            current.then(healthy => {
                clearTimeout(timeout);
                resolve(healthy);
            });
        });
    };
}

module.exports = { createMySqlHealth };
