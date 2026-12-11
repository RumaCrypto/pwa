/** Spanish source text of the Terms; Markdown subset read by parseLegal. */
export const TERMS_ES = `
## 1. Quiénes somos y aceptación

1.1. Estos Términos y Condiciones (los "Términos") regulan el uso de la plataforma web RUMA, disponible en app.ruma.live (la "Plataforma"). La Plataforma es operada por Daniel Arroyo, persona natural con RUC 0930875299001, domiciliado en Guayaquil, bajo la marca RUMA ("RUMA", "nosotros").

1.2. Al crear una cuenta, marcar la casilla de aceptación o usar la Plataforma, el Usuario declara que leyó, entendió y acepta estos Términos y la [Política de Privacidad](/legal/privacy). Esta aceptación electrónica tiene la misma validez que una firma, conforme a la Ley de Comercio Electrónico, Firmas Electrónicas y Mensajes de Datos del Ecuador.

1.3. Si el Usuario no está de acuerdo con estos Términos, no debe usar la Plataforma.

1.4. Ninguna disposición de estos Términos limita los derechos que la Ley Orgánica de Defensa del Consumidor reconoce de forma irrenunciable al Usuario.

## 2. Definiciones

- Usuario: persona natural mayor de edad que crea una cuenta y usa la Plataforma.
- USDC: activo digital estable emitido por Circle Internet Financial, un tercero ajeno a RUMA. No es moneda de curso legal en Ecuador ni un depósito bancario.
- Cuenta de autocustodia: herramienta digital, creada con la tecnología de Privy (un tercero independiente de RUMA), con la que el Usuario guarda y controla sus USDC. El Usuario accede a ella con su correo electrónico o con una llave de acceso (passkey) de su dispositivo, como su huella o reconocimiento facial. Solo el Usuario controla el acceso a ella.
- Protocolo P2P: el protocolo descentralizado P2P.me y sus contratos inteligentes, operados por terceros, que conectan a los Usuarios con Comerciantes.
- Comerciante o Proveedor de Liquidez: persona o empresa independiente, asignada por el Protocolo P2P, que envía o recibe moneda local a cambio de USDC.
- Operación: compra, venta o pago con código QR de USDC hecho a través de la Plataforma.
- Escrow: mecanismo del contrato inteligente que bloquea los USDC durante una Operación hasta que se completa, expira o se resuelve una disputa.

## 3. Naturaleza del servicio

3.1. RUMA es un proveedor de tecnología. La Plataforma es una interfaz que conecta la Cuenta de autocustodia del Usuario con el Protocolo P2P.

3.2. RUMA no es un banco, una cooperativa, una Sociedad Especializada de Depósitos y Pagos Electrónicos (SEDPES), una billetera electrónica en los términos de la normativa del Banco Central del Ecuador, una casa de cambio, un asesor de inversiones ni una entidad del sistema financiero nacional.

3.3. RUMA no recibe, guarda ni transfiere dinero de los Usuarios, ni en moneda local ni en dólares. Los pagos en moneda local se hacen directamente entre la cuenta bancaria del Usuario y la del Comerciante.

3.4. RUMA no custodia activos digitales. Las claves de la Cuenta de autocustodia se generan y quedan bajo control del Usuario. RUMA no puede acceder, congelar, recuperar ni transferir los USDC del Usuario.

3.5. RUMA no es parte de las Operaciones. Cada Operación se celebra entre el Usuario y un Comerciante independiente, a través del Protocolo P2P.

3.6. La Plataforma no ofrece intereses, rendimientos ni ganancias garantizadas sobre los saldos.

3.7. Actualmente, cuando un Usuario paga en un comercio mediante código QR, el comercio recibe dólares por transferencia bancaria local del Comerciante, no USDC. El USDC no es un medio de pago autorizado en Ecuador.

## 4. Registro, elegibilidad y verificación de identidad

4.1. Para usar la Plataforma el Usuario debe:

- ser persona natural de 18 años o más, con capacidad legal para contratar;
- residir en un país donde el servicio esté disponible y donde su uso no esté prohibido;
- no figurar en listas de sanciones nacionales o internacionales, ni actuar en nombre de alguien que figure en ellas;
- tener una sola cuenta personal.

4.2. El Usuario debe completar la verificación de identidad (KYC) que pide el Protocolo P2P. La hace directamente P2P.me: RUMA no recibe ni guarda esos documentos. Esto puede incluir su documento de identidad, una selfie y datos de contacto. Sin esa verificación, algunas funciones o límites pueden no estar disponibles.

4.3. El Usuario declara que la información que entrega es verdadera, completa y actual, y se obliga a mantenerla así.

4.4. La cuenta es personal e intransferible. El Usuario no puede prestarla, venderla ni operar por cuenta de terceros.

4.5. El Usuario es el único responsable de proteger su dispositivo, su correo electrónico, sus llaves de acceso (passkeys), códigos y el acceso a su Cuenta de autocustodia. Si pierde ese acceso, RUMA no puede recuperar sus fondos.

## 5. Operaciones P2P

### Compra de USDC

5.1. El Usuario elige el monto y el medio de pago. Luego envía el monto exacto, en una sola transferencia, desde una cuenta bancaria a su nombre, a la cuenta del Comerciante que se muestra y dentro del plazo indicado. Cuando el Comerciante confirma el pago, el Protocolo P2P libera los USDC a la Cuenta de autocustodia del Usuario.

5.2. El Usuario solo debe marcar la Operación como pagada cuando la transferencia ya haya salido de su cuenta.

### Venta de USDC y pagos con QR

5.3. El Usuario indica una cuenta bancaria a su nombre y confirma. Sus USDC quedan bloqueados en el Escrow hasta que el Comerciante paga la moneda local y el Escrow los libera. Los datos bancarios viajan cifrados directamente al Comerciante: ni RUMA ni P2P.me pueden verlos. Un pago con código QR se trata como una venta: el Usuario debe revisar el beneficiario y el monto antes de confirmar.

5.4. Mientras los USDC estén en el Escrow, ni el Usuario ni RUMA pueden moverlos ni recuperarlos.

### Comerciantes

5.5. El Protocolo P2P asigna al Comerciante de forma automática. El Usuario no puede elegirlo. Los Comerciantes, P2P.me y sus operadores son terceros independientes de RUMA. Cada Comerciante es el único responsable de la moneda local que envía o recibe, y de cumplir sus propias obligaciones de licencias, impuestos y prevención de lavado de activos en su país.

### Tiempos y expiración

5.6. Una Operación puede completarse en pocos minutos, pero los tiempos dependen de los bancos, los Comerciantes y la red blockchain, y no están garantizados.

5.7. Si nadie acepta la orden o un paso no se completa a tiempo, la Operación expira. En una venta que expira antes de que se envíe la moneda local, los USDC vuelven a la Cuenta de autocustodia del Usuario. En una compra que expira después de que el Usuario pagó, debe escribir a soporte con el número de orden y el comprobante. La gestión de ese reclamo corresponde al Protocolo P2P, según sus propias reglas, y la devolución de la moneda local la hace el Comerciante. RUMA no la garantiza.

### Comprobantes y disputas

5.8. Capturas de pantalla, notificaciones o mensajes no son prueba de pago. El Usuario debe guardar sus comprobantes bancarios al menos 180 días.

5.9. Si el Usuario pagó y no recibió USDC, o si sus USDC están bloqueados y no recibió la moneda local, puede abrir una disputa desde la Plataforma dentro del plazo indicado. La disputa la resuelve el Protocolo P2P según sus propias reglas. RUMA solo ayuda a abrirla, enviar pruebas y seguir su estado, y no decide el resultado.

5.10. Las Operaciones registradas en blockchain son irreversibles. RUMA no puede cancelarlas, revertirlas ni modificarlas.

5.11. Los errores del Usuario (cuenta, monto o beneficiario equivocados) no pueden ser recuperados por RUMA. Los bloqueos o reversiones que haga un banco deben resolverse directamente con ese banco.

### Límites y tipo de cambio

5.12. Hay montos mínimos y máximos por Operación, por día y por período. Varían según país, medio de pago y nivel de verificación. RUMA puede fijar límites menores a los del Protocolo P2P.

5.13. El tipo de cambio lo fija el Protocolo P2P con precios de referencia y puede diferir de las tasas oficiales. Antes de confirmar, la Plataforma muestra el monto final de la Operación.

5.14. RUMA y los Comerciantes nunca pedirán al Usuario completar una Operación fuera de la Plataforma. Cualquier pedido así debe tratarse como un intento de fraude.

## 6. Comisiones e impuestos

6.1. RUMA cobra una comisión de hasta 0,25% del monto de cada Operación, que se descuenta en USDC. Este porcentaje puede cambiar conforme al numeral 6.3. El Protocolo P2P y los Comerciantes pueden aplicar su propio diferencial. Antes de confirmar, la Plataforma muestra el total que pagará o recibirá el Usuario.

6.2. Los bancos, los medios de pago y la red blockchain pueden cobrar cargos adicionales, que RUMA no controla.

6.3. RUMA puede crear o cambiar comisiones avisando antes en la Plataforma. Los cambios no afectan a las Operaciones ya confirmadas.

6.4. Al confirmar una Operación, el Usuario autoriza el cobro de la comisión. La comisión solo se cobra si la Operación se completa con éxito. Si expira, se cancela o no se completa, no se cobra.

6.5. El Usuario es el único responsable de declarar y pagar los impuestos que generen sus Operaciones, incluido el Impuesto a la Renta y el Impuesto a la Salida de Divisas si corresponden, y de cumplir las normas cambiarias de su país.

## 7. Usos prohibidos y prevención de lavado de activos

7.1. El Usuario se obliga a no usar la Plataforma para:

- lavar activos, financiar el terrorismo u otros delitos, o evadir sanciones;
- operar con fondos de origen ilícito o que no le pertenezcan;
- pagar o cobrar desde o hacia cuentas de terceros;
- defraudar a Comerciantes, a otros Usuarios o a RUMA;
- evadir impuestos, controles cambiarios o las restricciones geográficas del servicio;
- usar USDC como medio de pago donde la ley no lo permita;
- crear varias cuentas, atacar la Plataforma, explotar sus fallas o interferir con su funcionamiento.

7.2. El Usuario declara, bajo su responsabilidad, que los fondos que usa en sus Operaciones tienen origen lícito.

7.3. RUMA puede pedir información o documentos adicionales sobre el origen de los fondos. También puede reportar operaciones inusuales o sospechosas a la Unidad de Análisis Financiero y Económico (UAFE) o a la autoridad competente, y entregar información cuando una autoridad lo requiera legalmente.

7.4. Si los fondos que recibe el Usuario se vinculan con fraude o delitos, su banco puede congelar su cuenta aunque haya actuado de buena fe. RUMA no responde por esos bloqueos.

## 8. Riesgos de los activos digitales

Al usar la Plataforma, el Usuario reconoce y acepta estos riesgos:

- No es dinero legal: el USDC no es moneda de curso legal en Ecuador ni un medio de pago autorizado. Tampoco es un depósito bancario ni está cubierto por el Seguro de Depósitos.
- Emisor: el valor del USDC depende de Circle, su emisor. Si el emisor falla o el USDC pierde su paridad con el dólar, el Usuario puede perder dinero.
- Tecnología: los contratos inteligentes, la red blockchain y el Protocolo P2P pueden fallar, ser atacados, pausarse o cambiar sus reglas.
- Terceros: RUMA depende del Protocolo P2P, de Privy, de los Comerciantes, los bancos, los medios de pago y los proveedores de precios, que no controla.
- Autocustodia: si el Usuario pierde el acceso a su Cuenta de autocustodia o sus credenciales, nadie puede recuperar sus fondos.
- Regulación: las leyes sobre activos digitales pueden cambiar en Ecuador o en otros países y limitar o impedir el servicio.

RUMA no garantiza ganancias, rendimientos ni el valor del USDC, y nada en la Plataforma es asesoría financiera, legal ni tributaria.

## 9. Limitación de responsabilidad e indemnidad

9.1. La Plataforma se ofrece "tal como está" y "según disponibilidad". RUMA hará esfuerzos razonables para que funcione bien, pero no garantiza que esté libre de errores o interrupciones.

9.2. En la medida permitida por la ley ecuatoriana, RUMA no responde por:

- actos u omisiones de los Comerciantes, el Protocolo P2P, Privy, Circle, los bancos u otros terceros;
- fallas de la red blockchain, de los contratos inteligentes o del Protocolo P2P;
- pérdidas por errores del Usuario, por pérdida de su acceso a la Cuenta de autocustodia o por no seguir estos Términos;
- variaciones en el valor del USDC o en el tipo de cambio;
- daños indirectos, lucro cesante o pérdida de oportunidades;
- eventos de caso fortuito o fuerza mayor.

9.3. En la medida permitida por la ley, la responsabilidad total de RUMA frente al Usuario no superará el monto de las comisiones que el Usuario haya pagado a RUMA en los 12 meses anteriores al hecho que origina el reclamo.

9.4. Estas limitaciones no se aplican cuando el daño se deba a dolo o culpa grave de RUMA, ni en los casos en que la Ley Orgánica de Defensa del Consumidor no permita limitar la responsabilidad.

9.5. El Usuario se obliga a mantener indemne a RUMA, sus socios y colaboradores frente a reclamos de terceros causados por su incumplimiento de estos Términos o de la ley.

## 10. Suspensión, bloqueo y terminación

10.1. RUMA puede limitar, suspender o cerrar el acceso de un Usuario a la Plataforma cuando:

- incumpla estos Términos o la ley;
- haya indicios de fraude, lavado de activos u otra actividad ilícita;
- no complete la verificación de identidad o no entregue la información solicitada;
- una autoridad competente lo ordene.

10.2. Cuando la ley lo permita y no afecte una investigación, RUMA informará al Usuario el motivo.

10.3. Como los USDC están en la Cuenta de autocustodia del Usuario, cerrar su cuenta en RUMA no le quita la propiedad de sus USDC. Seguirá teniendo acceso a ellos con sus propias credenciales, fuera de la Plataforma.

10.4. El Usuario puede dejar de usar la Plataforma en cualquier momento. Antes de hacerlo, puede exportar la clave de su Cuenta de autocustodia para seguir usando sus USDC en otra aplicación compatible, y pedir a info@ruma.live que se eliminen sus datos de acceso. Conviene que no tenga Operaciones pendientes.

10.5. RUMA puede modificar, pausar o descontinuar la Plataforma, o dejar de ofrecerla en algún país, avisando con la anticipación razonable.

## 11. Datos personales

11.1. RUMA trata los datos personales del Usuario conforme a la Ley Orgánica de Protección de Datos Personales del Ecuador y a su [Política de Privacidad](/legal/privacy), que forma parte de estos Términos.

11.2. RUMA no almacena datos personales de los Usuarios en servidores propios. Los datos de acceso los gestiona Privy, la verificación de identidad la hace P2P.me y los datos bancarios viajan cifrados directamente al Comerciante.

11.3. Esos terceros tratan los datos según sus propias políticas de privacidad, y algunos están fuera del Ecuador. RUMA entrega información a las autoridades solo cuando la ley lo exige.

11.4. El Usuario puede ejercer sus derechos de acceso, rectificación, eliminación, oposición y portabilidad escribiendo a info@ruma.live. Algunos datos deben conservarse por obligaciones legales de prevención de lavado de activos.

11.5. Las transacciones en blockchain son públicas y permanentes. RUMA no puede borrarlas.

11.6. RUMA puede enviar al Usuario avisos necesarios del servicio, como cambios en estos Términos, alertas de seguridad o el estado de una Operación. RUMA solo enviará novedades o promociones si el Usuario lo autoriza expresamente, y puede retirar esa autorización en cualquier momento.

## 12. Disposiciones finales

### Propiedad intelectual

12.1. La marca RUMA, su logo, el diseño y el software de la Plataforma pertenecen a RUMA. Se concede al Usuario una licencia limitada, personal, revocable y no transferible para usar la Plataforma según estos Términos.

### Cambios a estos Términos

12.2. RUMA puede modificar estos Términos. Los cambios importantes se avisarán en la Plataforma o por correo al menos 15 días antes de que entren en vigencia. Si el Usuario sigue usando la Plataforma después de esa fecha, se entiende que acepta los cambios. Si no está de acuerdo, puede dejar de usar la Plataforma.

### Ley aplicable y solución de conflictos

12.3. Estos Términos se rigen por las leyes de la República del Ecuador.

12.4. Ante cualquier reclamo, el Usuario debe primero escribir a info@ruma.live. RUMA responderá en un plazo de 15 días hábiles.

12.5. Si no se llega a un acuerdo, las partes pueden acudir a mediación en un centro de mediación de Guayaquil. Si la mediación no resuelve el conflicto, serán competentes los jueces de Guayaquil, sin perjuicio de los derechos que la ley reconoce al Usuario como consumidor.

### Otras disposiciones

12.6. Si alguna cláusula se declara inválida, las demás siguen vigentes.

12.7. Que RUMA no exija el cumplimiento de una cláusula en un momento dado no significa que renuncie a ella.

12.8. El Usuario no puede ceder sus derechos bajo estos Términos sin autorización de RUMA.

### Contacto

12.9. Soporte: info@ruma.live · Privacidad: info@ruma.live · Domicilio: Guayaquil.

`;
