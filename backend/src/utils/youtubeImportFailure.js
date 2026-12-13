const youtubeMaxMinutes = 120;

function youtubeImportFailure({ stdout = '', stderr = '', code, killed } = {}) {
    if (code === 'ENOENT') return [503, 'yt-dlp no está instalado en el servidor.'];
    if (killed || code === 'ETIMEDOUT') return [504, 'La descarga y conversión superaron el límite de 15 minutos.'];
    const metadata = /^NEHLI_INFO:([\d.]+|NA):([a-z_]+|NA)\s*$/m.exec(stdout);
    const duration = Number(metadata?.[1]);
    if (metadata?.[2] === 'is_live' || metadata?.[2] === 'is_upcoming') {
        return [422, 'El vídeo está en directo o aún no se ha emitido.'];
    }
    if (duration > youtubeMaxMinutes * 60) {
        const seconds = Math.floor(duration);
        return [422, 'El vídeo dura ' + Math.floor(seconds / 60) + ' min ' + (seconds % 60) +
            ' s y supera el límite de ' + youtubeMaxMinutes + ' minutos.'];
    }

    const output = stdout + '\n' + stderr;
    if (/larger than max-filesize|exceeds (?:the )?maximum file size/i.test(output)) {
        return [413, 'El archivo de audio de YouTube supera 100 MiB.'];
    }
    if (/no space left on device/i.test(stderr)) return [507, 'No hay espacio libre para guardar la pista.'];
    if (/permission denied|read-only file system/i.test(stderr)) return [422, 'El servidor no pudo escribir el archivo de audio.'];
    if (/ff(?:mpeg|probe).*(?:not found|not installed)|postprocessing:|audio conversion failed/i.test(stderr)) {
        return [422, 'FFmpeg no pudo convertir o completar el archivo de audio.'];
    }
    if (/private video|video unavailable|has been removed|not available in your country|members.only/i.test(stderr)) {
        return [422, 'El vídeo de YouTube es privado, está restringido o ya no está disponible.'];
    }
    if (/sign in to confirm|login required|sign in to verify/i.test(stderr)) {
        return [422, 'YouTube exige iniciar sesión o verificar la cuenta para acceder a este vídeo.'];
    }
    if (/signature solving failed|n challenge solving failed|error solving .*challenge/i.test(stderr)) {
        return [422, 'yt-dlp no pudo resolver la firma de YouTube para obtener el audio.'];
    }
    if (/requested format is not available|no video formats found/i.test(stderr)) {
        return [422, 'YouTube no ofreció un formato de audio compatible para este vídeo.'];
    }
    if (/HTTP Error 429|too many requests/i.test(stderr)) return [429, 'YouTube limitó temporalmente las solicitudes.'];
    if (/HTTP Error 403/i.test(stderr)) return [422, 'YouTube rechazó el acceso a la pista de audio (HTTP 403).'];
    if (/timed out|unable to download webpage|network is unreachable|temporary failure in name resolution/i.test(stderr)) {
        return [422, 'Falló la conexión del servidor con YouTube.'];
    }
    if (metadata?.[1] === 'NA' || metadata?.[1] === undefined && /does not pass filter/i.test(output)) {
        return [422, 'YouTube no proporcionó una duración que Nehli pudiera verificar.'];
    }
    return [422, 'yt-dlp terminó sin guardar un archivo de audio.'];
}

module.exports = { youtubeMaxMinutes, youtubeImportFailure };
