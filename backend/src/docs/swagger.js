const path = require('node:path');
const swaggerJsdoc = require('swagger-jsdoc');

const jsonBody = schema => ({ required: true, content: { 'application/json': { schema } } });
const bearer = [{ bearerAuth: [] }];
const mediaSession = [...bearer, { mediaCookie: [] }];
const string = { type: 'string' };
const youtubeUrl = { type: 'string', format: 'uri' };

module.exports = swaggerJsdoc({
    swaggerDefinition: {
        openapi: '3.0.0',
        info: {
            title: 'API de Nehli',
            version: '1.0.1',
            description: 'Referencia de autenticación, vídeo, reproducción y operaciones principales de Música.'
        },
        servers: [{ url: '/api' }],
        components: {
            securitySchemes: {
                bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
                mediaCookie: { type: 'apiKey', in: 'cookie', name: 'nehli_media_session' }
            },
            schemas: {
                authRegister: {
                    type: 'object',
                    required: ['username', 'email', 'password', 'passwordConfirmation', 'invitation', 'challengeId', 'challengeAnswer'],
                    properties: {
                        username: { type: 'string', minLength: 4, maxLength: 24 },
                        email: { type: 'string', format: 'email' },
                        password: { type: 'string', format: 'password', minLength: 4, maxLength: 24 },
                        passwordConfirmation: { type: 'string', format: 'password' },
                        invitation: string,
                        challengeId: string,
                        challengeAnswer: { type: 'string', pattern: '^[0-9]{5}$' }
                    }
                },
                authLogin: {
                    type: 'object',
                    required: ['username', 'password'],
                    properties: { username: string, password: { type: 'string', format: 'password' }, remember: { type: 'boolean', default: false } }
                }
            }
        },
        paths: {
            '/auth/register/challenge': {
                get: {
                    tags: ['auth'],
                    summary: 'Solicita un reto visual de registro',
                    responses: {
                        200: {
                            description: 'Identificador del reto e imagen BMP como URL de datos',
                            content: { 'application/json': { schema: {
                                type: 'object', properties: { id: string, image: string }
                            } } }
                        },
                        429: { description: 'Demasiadas solicitudes' }
                    }
                }
            },
            '/musica/catalog': {
                get: {
                    tags: ['Música'],
                    summary: 'Consulta el catálogo y obtiene la cookie de sesión multimedia',
                    security: bearer,
                    responses: {
                        200: { description: 'Álbumes, pistas y estado del escaneo' },
                        401: { description: 'Sesión necesaria' },
                        403: { description: 'Acceso a Música denegado' }
                    }
                }
            },
            '/musica/download/{id}': {
                get: {
                    tags: ['Música'],
                    summary: 'Descarga el archivo original de una pista',
                    security: mediaSession,
                    parameters: [{ in: 'path', name: 'id', required: true, schema: string }],
                    responses: {
                        200: { description: 'Archivo adjunto en su formato original' },
                        206: { description: 'Fragmento solicitado mediante Range' },
                        401: { description: 'Sesión necesaria' },
                        403: { description: 'Acceso a Música denegado' },
                        404: { description: 'Pista no disponible' }
                    }
                }
            },
            '/music-import/youtube': {
                post: {
                    tags: ['Importación musical'],
                    summary: 'Importa el audio de un vídeo de YouTube como MP3',
                    security: bearer,
                    requestBody: jsonBody({
                        type: 'object', required: ['url'],
                        properties: { url: youtubeUrl, folder: { type: 'string', default: 'Importaciones' }, newFolder: string }
                    }),
                    responses: {
                        201: { description: 'MP3 creado en la carpeta de destino' },
                        400: { description: 'Enlace o destino no válido' },
                        403: { description: 'Se requiere una cuenta administradora' },
                        409: { description: 'El destino no está disponible o el vídeo ya está guardado' },
                        422: { description: 'No se pudo importar el audio' },
                        504: { description: 'Se alcanzó el límite de procesamiento' }
                    }
                }
            },
            '/music-import/youtube/playlist': {
                post: {
                    tags: ['Importación musical'],
                    summary: 'Enumera los identificadores de una lista de reproducción de YouTube',
                    description: 'Importa después cada identificador con POST /music-import/youtube.',
                    security: bearer,
                    requestBody: jsonBody({ type: 'object', required: ['url'], properties: { url: youtubeUrl } }),
                    responses: {
                        200: {
                            description: 'Identificadores únicos en el orden de la lista',
                            content: { 'application/json': { schema: {
                                type: 'object', properties: { ids: { type: 'array', items: string } }
                            } } }
                        },
                        400: { description: 'Enlace de lista no válido' },
                        403: { description: 'Se requiere una cuenta administradora' },
                        422: { description: 'Lista no disponible o vacía' }
                    }
                }
            }
        }
    },
    apis: [path.resolve(__dirname, '../routes/*.js').replace(/\\/g, '/')]
});
