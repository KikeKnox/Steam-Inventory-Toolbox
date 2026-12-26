# Steam Inventory Toolbox

Script para Tampermonkey (Chrome, Edge, Firefox) con herramientas para el inventario y las insignias de Steam.
Solo se comunica con `steamcommunity.com`: no carga librerías ni envía datos a terceros.

## Instalación

1. Instala [Tampermonkey](https://www.tampermonkey.net/). En Chrome y Edge, activa también «Permitir scripts de usuario» en los detalles de la extensión.
2. En Tampermonkey: Crear un nuevo script, pega el contenido de `steam-inventory-toolbox.user.js` y guarda. Para actualizar, sustituye todo el contenido.
3. Abre tu inventario, tus insignias o el mercado con la sesión iniciada. En tu inventario verás una barra de botones bajo el buscador de Steam; en todas ellas, el botón «Toolbox» abajo a la derecha.

## Qué hace

- **Inventario**: se trabaja sobre la propia página de Steam, con sus pestañas, páginas y filtros.
  - Para marcar objetos: Ctrl+clic, Mayús+clic (rango) o el botón «Selección múltiple», con el que basta un clic. Sin eso, el clic abre la ficha como siempre.
  - «Seleccionar todo lo filtrado» abarca todas las páginas, no solo la que ves. «Seleccionar repetidos» deja una copia de cada.
  - Con lo marcado puedes vender, convertir en gemas, abrir sobres o ver precios.
  - En la pestaña Inventario del Toolbox está lo mismo en una sola lista, que además se ordena por precio. Tiene los mismos filtros avanzados que Steam (juego, tipo, borde, comerciable, intercambiable…), más «Convertible en gemas».
- **Insignias**: busca todas las que puedes fabricar y las fabrica de una en una o todas a la vez, eligiendo los niveles. En tu página de insignias hay además un botón «Fabricar aquí» en cada una.
- **Regalar cromos**: en cada insignia lista para fabricar, envía a un amigo una oferta de intercambio con juegos completos de cromos, sin pedir nada a cambio. También se pueden regalar los de varias insignias a la vez.
- **Valor total**: suma el último precio de venta conocido de todos tus objetos, con el neto tras comisiones.

## Conviene saber

- Convertir en gemas, abrir sobres y fabricar no se puede deshacer.
- «Fabricar aquí» y el botón «Fabricar» de cada fila actúan sin pedir confirmación. Las acciones en bloque sí la piden.
- Las ventas y los regalos se confirman en la app móvil de Steam. El regalo, además, lo tiene que aceptar tu amigo; hasta entonces puedes cancelarlo desde tus ofertas enviadas.
- La selección se conserva al cambiar de página o de filtro (se indica cuántos quedan fuera del filtro) y se pierde al cambiar de juego.
- Lo vendido, convertido o abierto queda atenuado hasta que pulses «Actualizar inventario».
- Solo se regalan cromos que Steam permita intercambiar. Si tu cuenta no tiene el autenticador móvil, Steam retiene los cromos unos días; el script avisa antes de enviar.
- El último precio de venta es el del último tramo con ventas en el gráfico del mercado (por horas en el último mes, por días en lo anterior). Un objeto sin ventas conocidas no suma.
- Steam limita las consultas de precios. El script hace una por segundo y guarda los precios 24 horas (30 minutos al vender).
- Si una insignia de evento se queda en nivel 5 (o 1 si es reluciente) y te sobran cromos, vuelve a buscar: a partir de ahí se fabrica sin límite.
- Si cambias de cuenta de Steam en otra pestaña, recarga las que ya tuvieras abiertas. El script lo comprueba y se niega a actuar con otra cuenta.
- Si Steam no contesta a una acción, el objeto o la insignia sale de la lista: recarga y comprueba cómo quedó antes de repetir.
- Las condiciones de Steam no permiten la automatización. Úsalo bajo tu responsabilidad (ver [Aviso legal](#aviso-legal)).

## Protecciones

- **Suplantación**: al regalar se muestra el SteamID y un enlace al perfil. Avisa si es la primera vez que envías a esa cuenta, si ha cambiado de nombre o si otro amigo tiene un nombre casi igual.
- **Precios manipulados**: cada precio se compara con el habitual de los últimos 30 días y con la mejor orden de compra. Vender muy por debajo pide una confirmación aparte.
- **Código**: los nombres que eligen otras personas nunca se interpretan como HTML, las peticiones solo pueden ir a `steamcommunity.com` y el script no se actualiza solo.

Lo que el script no puede evitar: si tu cuenta o tu ordenador están comprometidos, un atacante puede cambiar una oferta después de enviarla. Comprueba siempre el destinatario en la app móvil antes de confirmar, y revisa que no haya ninguna clave que no hayas creado tú en <https://steamcommunity.com/dev/apikey>.

## Aviso legal

Este script se ofrece «tal cual», sin garantía de ningún tipo. Quien lo usa asume todos los riesgos. En la medida en que lo permita la ley, el autor no responde de ningún daño o pérdida derivados de su uso, de su mal uso o de sus fallos, entre ellos:

- objetos, cromos, gemas o saldo perdidos, vendidos a un precio equivocado o enviados a quien no debían;
- restricciones, bloqueos o cierre de la cuenta de Steam por parte de Valve;
- precios o valoraciones incorrectos o desactualizados.

Es un proyecto independiente, sin relación con Valve Corporation ni con su respaldo. Steam y el logotipo de Steam son marcas de Valve Corporation.

## Licencia

© 2026 Aique ([KikeKnox](https://github.com/KikeKnox) en GitHub), bajo [licencia MIT](LICENSE). Puedes usar, copiar, modificar y redistribuir el script gratis, también con fines comerciales, siempre que conserves el aviso de copyright y el texto de la licencia. Si este resumen y el archivo `LICENSE` no coinciden, vale lo que dice `LICENSE`.
