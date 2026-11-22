const jwt = require('jsonwebtoken');
const { createHmac, randomUUID } = require('node:crypto');
const JWT_SECRET = process.env.JWT_SECRET;
const credentialVersion = passwordHash => createHmac('sha256', JWT_SECRET)
    .update('nehli/session/credentials\0' + (passwordHash || '')).digest('hex');

/**
 * Genera y firma un token JWT con los datos mínimos necesarios del usuario.
 * Solo incluye id, username y role — sin datos sensibles ni innecesarios.
 * @param {object} user - Objeto usuario (instancia Sequelize)
 * @returns {Promise<string>} Token JWT firmado
 */
const tokenSign = async (user, expiresIn = '12h', sessionId = randomUUID()) => {
    const sign = jwt.sign(
        {
            id: user.id,
            username: user.username,
            role: user.role,
            credentials: credentialVersion(user.password),
        },
        JWT_SECRET,
        {
            expiresIn, jwtid: sessionId, algorithm: 'HS256'
        }
    );

    return sign;
};

/**
 * Verifica y decodifica un token JWT.
 * @param {string} tokenJwt - Token JWT a verificar
 * @returns {Promise<object|null>} Payload decodificado, o null si es inválido/expirado
 */
const verifyToken = async (tokenJwt) => {
    try {
        return jwt.verify(tokenJwt, JWT_SECRET, { algorithms: ['HS256'] });
    } catch (error) {
        return null;
    }
};

module.exports = { tokenSign, verifyToken, credentialVersion };
