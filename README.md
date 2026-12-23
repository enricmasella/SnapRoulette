# SnapRoulette

Un juego rápido para picarte con tus amigos: cada uno conecta su móvil a la misma sala, el juego saca al azar unas cuantas fotos o vídeos de su galería, y se mezclan todas. En cada ronda sale una en pantalla y tienes pocos segundos para adivinar de quién es. Cuanto más rápido aciertes, más puntos sumas.

## Cómo va una partida

1. Creas una sala o entras con un código de 5 letras (o pasando directamente el enlace de la sala).
2. Eliges qué entra en juego: solo fotos, solo vídeos o modo mixto, y cuántas rondas queréis.
3. Cada jugador da acceso a sus fotos y el juego le saca unas al azar. Si no le convencen, saca otras distintas (todas, no de una en una); cuando se las queda, se suben.
4. Empieza la partida: sale una foto en la mesa y la lanzas hacia el nombre de su dueño, o tocas el nombre, antes de que se acabe el tiempo.
5. Al terminar, el anfitrión pulsa "Otra partida" y volvéis todos a la sala. Ahí puede cambiar el modo, las rondas y su duración, y también puede entrar quien llegó tarde.

## Cómo está montado

El proyecto es un monorepo con TypeScript dividido en tres partes:

- `packages/shared`: los tipos, esquemas de Zod y los eventos que viajan por Socket.IO.
- `apps/server`: servidor con Node.js y Socket.IO. Lleva el estado de las salas, los turnos, las puntuaciones y guarda las fotos en memoria mientras dura la partida.
- `apps/client`: web hecha con React y Vite, pensada para usarse cómoda en el móvil. Las fotos se mueven con muelles propios (`src/lib/spring.ts`), fuera de React.
- `tools/`: un bot en Node para simular jugadores y probar partidas en local sin necesitar cuatro teléfonos a la vez.

## Ponerlo a rodar en local

Necesitas Node.js 20 o superior.

```bash
# Instalar dependencias
npm install

# Levantar servidor (:3001) y cliente (:5173) a la vez
npm run dev
```

Entras en `http://localhost:5173` y ya puedes crear sala o unirte.

Otros comandos habituales:

```bash
# Revisar formato y linter
npm run lint

# Comprobar tipos en todo el proyecto
npm run typecheck

# Correr los tests
npm test

# Meter un bot a una sala para probar
npm run bot -- CODIGO
```

## Detalles del servidor

- **Cero archivos en disco:** Las fotos y vídeos se guardan solo en la memoria RAM del servidor mientras la sala está viva. Si la sala se cierra o la gente se va, se limpian solas.
- **Comprobación real de archivos:** El servidor no se fía de la extensión que diga el navegador; mira los primeros bytes de cada archivo para confirmar que de verdad es una imagen o un vídeo válido.
- **Subidas controladas:** Cada foto se sube por separado con confirmación (ACK) para no saturar el canal del socket con paquetes gigantes.
- **Acceso a las fotos:** En Android y en el ordenador, con un navegador que tenga `showDirectoryPicker` (Chrome, Edge o Samsung Internet recientes), das permiso a la carpeta de la cámara y el juego la recuerda. En iPhone y en Firefox una web no puede pedir la galería entera: hay que marcar las fotos en el selector del sistema y el sorteo se hace entre esas.
- **Fotos ligeras y sin ubicación:** El navegador reduce cada foto (1600 px como mucho) antes de subirla, y con eso desaparecen los metadatos, incluida la ubicación GPS. Los vídeos y los GIF se suben tal cual, con sus metadatos, y hasta 20 MB cada uno.
- **Reconexión:** Si se te apaga la pantalla, se corta la red o recargas sin querer, vuelves solo a la partida. Tu sitio se guarda 3 minutos en el lobby y 1 minuto mientras se preparan las fotos. Si cerraste la pestaña, entra con el mismo nombre y el código.
- **Nadie bloquea la partida:** El anfitrión puede expulsar a un jugador o empezar sin esperar a quien no ha terminado sus fotos. Si el que está parado es el anfitrión, a los 90 segundos puede empezar cualquiera que esté listo.
- **Sin trampas:** El servidor no dice de quién es cada foto hasta que se revela.

## Despliegue y producción

Para compilar y arrancar:

```bash
npm run build
npm start
```

O con Docker:

```bash
docker compose up --build
```

### Variables de entorno (opcionales)

- `PORT`: puerto donde escucha el servidor (por defecto `3001`).
- `CORS_ORIGIN`: dominios permitidos para Socket.IO (por defecto `*`).
- `TRUST_PROXY`: ponlo a `1` si tienes un proxy delante (Nginx, Cloudflare, etc.) para que el control de conexiones use la IP real del usuario.

## Créditos

Las tres copias de la portada son de dominio público o CC0: el gato es de Stefan van der Walt, el café de Rachel Michetti y el cohete de SpaceX. La letra es [Archivo](https://github.com/Omnibus-Type/Archivo), con licencia OFL.
