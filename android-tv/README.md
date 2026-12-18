# Nehli para Android TV

Cliente para Android TV y Google TV (Android 8 o posterior). Abre la instalación de Nehli existente en una vista con navegación por mando y soporte de pantalla completa.

## Compilar e instalar

1. Abre esta carpeta en Android Studio con Android SDK Platform 36 y Gradle 8.13 o posterior compatible con Android Gradle Plugin 8.13.
2. Genera el APK de depuración desde **Build → Build APK(s)**.
3. Conecta el televisor con la depuración habilitada e instala el APK con `adb install -r app/build/outputs/apk/debug/app-debug.apk`.
4. Abre Nehli en el televisor e introduce la dirección web completa de tu instalación, incluida la ruta si la usas. El televisor debe poder acceder tanto al frontend como a la API de Nehli.

Para cambiar el servidor, usa Menú en el mando o vuelve atrás hasta llegar a la primera pantalla. La app admite HTTP para instalaciones dentro de una red de confianza y HTTPS para servidores con certificado válido. Los formatos reproducibles dependen del WebView del televisor y de las opciones de conversión de Nehli.
