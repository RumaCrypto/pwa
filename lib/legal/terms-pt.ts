/** Portuguese translation of the Terms; the Spanish text prevails. */
export const TERMS_PT = `
## 1. Quem somos e aceitação

1.1. Estes Termos e Condições (os "Termos") regulam o uso da plataforma web RUMA, disponível em app.ruma.live (a "Plataforma"). A Plataforma é operada por Daniel Arroyo, pessoa física com RUC 0930875299001, domiciliado em Guayaquil, sob a marca RUMA ("RUMA", "nós").

1.2. Ao criar uma conta, marcar a caixa de aceitação ou usar a Plataforma, o Usuário declara que leu, entendeu e aceita estes Termos e a [Política de Privacidade](/legal/privacy). Esta aceitação eletrônica tem a mesma validade que uma assinatura, conforme a Lei de Comércio Eletrônico, Assinaturas Eletrônicas e Mensagens de Dados do Equador.

1.3. Se o Usuário não concordar com estes Termos, não deve usar a Plataforma.

1.4. Nenhuma disposição destes Termos limita os direitos que a Lei Orgânica de Defesa do Consumidor reconhece ao Usuário de forma irrenunciável.

## 2. Definições

- Usuário: pessoa física maior de idade que cria uma conta e usa a Plataforma.
- USDC: ativo digital estável emitido pela Circle Internet Financial, um terceiro alheio à RUMA. Não é moeda de curso legal no Equador nem um depósito bancário.
- Conta de autocustódia: ferramenta digital, criada com a tecnologia da Privy (um terceiro independente da RUMA), com a qual o Usuário guarda e controla seus USDC. O Usuário a acessa com seu e-mail ou com uma chave de acesso (passkey) do seu dispositivo, como sua impressão digital ou reconhecimento facial. Só o Usuário controla o acesso a ela.
- Protocolo P2P: o protocolo descentralizado P2P.me e seus contratos inteligentes, operados por terceiros, que conectam os Usuários com Comerciantes.
- Comerciante ou Provedor de Liquidez: pessoa ou empresa independente, designada pelo Protocolo P2P, que envia ou recebe moeda local em troca de USDC.
- Operação: compra, venda ou pagamento com código QR de USDC feito por meio da Plataforma.
- Escrow: mecanismo do contrato inteligente que bloqueia os USDC durante uma Operação até que ela seja concluída, expire ou uma disputa seja resolvida.

## 3. Natureza do serviço

3.1. A RUMA é uma provedora de tecnologia. A Plataforma é uma interface que conecta a Conta de autocustódia do Usuário com o Protocolo P2P.

3.2. A RUMA não é um banco, uma cooperativa, uma Sociedade Especializada de Depósitos e Pagamentos Eletrônicos (SEDPES), uma carteira eletrônica nos termos da regulamentação do Banco Central do Equador, uma casa de câmbio, uma assessora de investimentos nem uma entidade do sistema financeiro nacional.

3.3. A RUMA não recebe, guarda nem transfere dinheiro dos Usuários, nem em moeda local nem em dólares. Os pagamentos em moeda local são feitos diretamente entre a conta bancária do Usuário e a do Comerciante.

3.4. A RUMA não custodia ativos digitais. As chaves da Conta de autocustódia são geradas e ficam sob controle do Usuário. A RUMA não pode acessar, congelar, recuperar nem transferir os USDC do Usuário.

3.5. A RUMA não é parte das Operações. Cada Operação é celebrada entre o Usuário e um Comerciante independente, por meio do Protocolo P2P.

3.6. A Plataforma não oferece juros, rendimentos nem ganhos garantidos sobre os saldos.

3.7. Atualmente, quando um Usuário paga em um estabelecimento com código QR, o estabelecimento recebe dólares por transferência bancária local do Comerciante, não USDC. O USDC não é um meio de pagamento autorizado no Equador.

## 4. Cadastro, elegibilidade e verificação de identidade

4.1. Para usar a Plataforma o Usuário deve:

- ser pessoa física de 18 anos ou mais, com capacidade legal para contratar;
- residir em um país onde o serviço esteja disponível e onde seu uso não seja proibido;
- não constar em listas de sanções nacionais ou internacionais, nem agir em nome de alguém que conste nelas;
- ter uma única conta pessoal.

4.2. O Usuário deve concluir a verificação de identidade (KYC) exigida pelo Protocolo P2P. Ela é feita diretamente pela P2P.me: a RUMA não recebe nem guarda esses documentos. Pode incluir seu documento de identidade, uma selfie e dados de contato. Sem essa verificação, algumas funções ou limites podem não estar disponíveis.

4.3. O Usuário declara que as informações que fornece são verdadeiras, completas e atuais, e se obriga a mantê-las assim.

4.4. A conta é pessoal e intransferível. O Usuário não pode emprestá-la, vendê-la nem operar por conta de terceiros.

4.5. O Usuário é o único responsável por proteger seu dispositivo, seu e-mail, suas chaves de acesso (passkeys), códigos e o acesso à sua Conta de autocustódia. Se perder esse acesso, a RUMA não pode recuperar seus fundos.

## 5. Operações P2P

### Compra de USDC

5.1. O Usuário escolhe o valor e o meio de pagamento. Depois envia o valor exato, em uma única transferência, de uma conta bancária em seu nome, para a conta do Comerciante exibida e dentro do prazo indicado. Quando o Comerciante confirma o pagamento, o Protocolo P2P libera os USDC para a Conta de autocustódia do Usuário.

5.2. O Usuário só deve marcar a Operação como paga quando a transferência já tiver saído da sua conta.

### Venda de USDC e pagamentos com QR

5.3. O Usuário informa uma conta bancária em seu nome e confirma. Seus USDC ficam bloqueados no Escrow até que o Comerciante pague a moeda local e o Escrow os libere. Os dados bancários viajam criptografados diretamente ao Comerciante: nem a RUMA nem a P2P.me podem vê-los. Um pagamento com código QR é tratado como uma venda: o Usuário deve conferir o beneficiário e o valor antes de confirmar.

5.4. Enquanto os USDC estiverem no Escrow, nem o Usuário nem a RUMA podem movê-los ou recuperá-los.

### Comerciantes

5.5. O Protocolo P2P designa o Comerciante de forma automática. O Usuário não pode escolhê-lo. Os Comerciantes, a P2P.me e seus operadores são terceiros independentes da RUMA. Cada Comerciante é o único responsável pela moeda local que envia ou recebe, e por cumprir suas próprias obrigações de licenças, impostos e prevenção à lavagem de dinheiro em seu país.

### Prazos e expiração

5.6. Uma Operação pode ser concluída em poucos minutos, mas os prazos dependem dos bancos, dos Comerciantes e da rede blockchain, e não são garantidos.

5.7. Se ninguém aceitar a ordem ou uma etapa não for concluída a tempo, a Operação expira. Em uma venda que expira antes do envio da moeda local, os USDC voltam para a Conta de autocustódia do Usuário. Em uma compra que expira depois que o Usuário pagou, ele deve escrever ao suporte com o número da ordem e o comprovante. A gestão dessa reclamação cabe ao Protocolo P2P, segundo suas próprias regras, e a devolução da moeda local é feita pelo Comerciante. A RUMA não a garante.

### Comprovantes e disputas

5.8. Capturas de tela, notificações ou mensagens não são prova de pagamento. O Usuário deve guardar seus comprovantes bancários por pelo menos 180 dias.

5.9. Se o Usuário pagou e não recebeu USDC, ou se seus USDC estão bloqueados e não recebeu a moeda local, pode abrir uma disputa pela Plataforma dentro do prazo indicado. A disputa é resolvida pelo Protocolo P2P segundo suas próprias regras. A RUMA apenas ajuda a abri-la, enviar provas e acompanhar seu status, e não decide o resultado.

5.10. As Operações registradas em blockchain são irreversíveis. A RUMA não pode cancelá-las, revertê-las nem modificá-las.

5.11. Os erros do Usuário (conta, valor ou beneficiário errados) não podem ser recuperados pela RUMA. Os bloqueios ou estornos feitos por um banco devem ser resolvidos diretamente com esse banco.

### Limites e taxa de câmbio

5.12. Há valores mínimos e máximos por Operação, por dia e por período. Eles variam conforme o país, o meio de pagamento e o nível de verificação. A RUMA pode fixar limites menores que os do Protocolo P2P.

5.13. A taxa de câmbio é fixada pelo Protocolo P2P com preços de referência e pode diferir das taxas oficiais. Antes de confirmar, a Plataforma mostra o valor final da Operação.

5.14. A RUMA e os Comerciantes nunca pedirão ao Usuário que conclua uma Operação fora da Plataforma. Qualquer pedido assim deve ser tratado como tentativa de fraude.

## 6. Tarifas e impostos

6.1. A RUMA cobra uma tarifa de até 0,25% do valor de cada Operação, descontada em USDC. Esse percentual pode mudar conforme o item 6.3. O Protocolo P2P e os Comerciantes podem aplicar seu próprio spread. Antes de confirmar, a Plataforma mostra o total que o Usuário pagará ou receberá.

6.2. Os bancos, os meios de pagamento e a rede blockchain podem cobrar encargos adicionais, que a RUMA não controla.

6.3. A RUMA pode criar ou alterar tarifas avisando antes na Plataforma. As alterações não afetam Operações já confirmadas.

6.4. Ao confirmar uma Operação, o Usuário autoriza a cobrança da tarifa. A tarifa só é cobrada se a Operação for concluída com sucesso. Se expirar, for cancelada ou não for concluída, não é cobrada.

6.5. O Usuário é o único responsável por declarar e pagar os impostos gerados por suas Operações, incluindo o Imposto de Renda e o Imposto sobre a Saída de Divisas quando aplicáveis, e por cumprir as normas cambiais do seu país.

## 7. Usos proibidos e prevenção à lavagem de dinheiro

7.1. O Usuário se obriga a não usar a Plataforma para:

- lavar dinheiro, financiar o terrorismo ou outros crimes, ou burlar sanções;
- operar com fundos de origem ilícita ou que não lhe pertençam;
- pagar ou receber de ou para contas de terceiros;
- fraudar Comerciantes, outros Usuários ou a RUMA;
- sonegar impostos, burlar controles cambiais ou as restrições geográficas do serviço;
- usar USDC como meio de pagamento onde a lei não permita;
- criar várias contas, atacar a Plataforma, explorar suas falhas ou interferir em seu funcionamento.

7.2. O Usuário declara, sob sua responsabilidade, que os fundos que usa em suas Operações têm origem lícita.

7.3. A RUMA pode pedir informações ou documentos adicionais sobre a origem dos fundos. Também pode comunicar operações incomuns ou suspeitas à Unidade de Análise Financeira e Econômica (UAFE) ou à autoridade competente, e entregar informações quando uma autoridade as exigir legalmente.

7.4. Se os fundos que o Usuário recebe forem vinculados a fraude ou crimes, seu banco pode congelar sua conta mesmo que ele tenha agido de boa-fé. A RUMA não responde por esses bloqueios.

## 8. Riscos dos ativos digitais

Ao usar a Plataforma, o Usuário reconhece e aceita estes riscos:

- Não é dinheiro legal: o USDC não é moeda de curso legal no Equador nem um meio de pagamento autorizado. Também não é um depósito bancário nem está coberto pelo Seguro de Depósitos.
- Emissor: o valor do USDC depende da Circle, sua emissora. Se a emissora falhar ou o USDC perder sua paridade com o dólar, o Usuário pode perder dinheiro.
- Tecnologia: os contratos inteligentes, a rede blockchain e o Protocolo P2P podem falhar, ser atacados, ser pausados ou mudar suas regras.
- Terceiros: a RUMA depende do Protocolo P2P, da Privy, dos Comerciantes, dos bancos, dos meios de pagamento e dos provedores de preços, que ela não controla.
- Autocustódia: se o Usuário perder o acesso à sua Conta de autocustódia ou às suas credenciais, ninguém pode recuperar seus fundos.
- Regulação: as leis sobre ativos digitais podem mudar no Equador ou em outros países e limitar ou impedir o serviço.

A RUMA não garante ganhos, rendimentos nem o valor do USDC, e nada na Plataforma é assessoria financeira, jurídica ou tributária.

## 9. Limitação de responsabilidade e indenização

9.1. A Plataforma é oferecida "no estado em que se encontra" e "conforme disponibilidade". A RUMA fará esforços razoáveis para que funcione bem, mas não garante que esteja livre de erros ou interrupções.

9.2. Na medida permitida pela lei equatoriana, a RUMA não responde por:

- atos ou omissões dos Comerciantes, do Protocolo P2P, da Privy, da Circle, dos bancos ou de outros terceiros;
- falhas da rede blockchain, dos contratos inteligentes ou do Protocolo P2P;
- perdas por erros do Usuário, pela perda do seu acesso à Conta de autocustódia ou por não seguir estes Termos;
- variações no valor do USDC ou na taxa de câmbio;
- danos indiretos, lucros cessantes ou perda de oportunidades;
- eventos de caso fortuito ou força maior.

9.3. Na medida permitida pela lei, a responsabilidade total da RUMA perante o Usuário não excederá o valor das tarifas que o Usuário tenha pago à RUMA nos 12 meses anteriores ao fato que origina a reclamação.

9.4. Estas limitações não se aplicam quando o dano se deve a dolo ou culpa grave da RUMA, nem nos casos em que a Lei Orgânica de Defesa do Consumidor não permita limitar a responsabilidade.

9.5. O Usuário se obriga a manter a RUMA, seus sócios e colaboradores indenes de reclamações de terceiros causadas por seu descumprimento destes Termos ou da lei.

## 10. Suspensão, bloqueio e encerramento

10.1. A RUMA pode limitar, suspender ou encerrar o acesso de um Usuário à Plataforma quando:

- ele descumprir estes Termos ou a lei;
- houver indícios de fraude, lavagem de dinheiro ou outra atividade ilícita;
- ele não concluir a verificação de identidade ou não fornecer as informações solicitadas;
- uma autoridade competente o ordenar.

10.2. Quando a lei permitir e isso não afetar uma investigação, a RUMA informará ao Usuário o motivo.

10.3. Como os USDC estão na Conta de autocustódia do Usuário, encerrar sua conta na RUMA não tira dele a propriedade de seus USDC. Ele continuará tendo acesso a eles com suas próprias credenciais, fora da Plataforma.

10.4. O Usuário pode deixar de usar a Plataforma a qualquer momento. Antes disso, pode exportar a chave da sua Conta de autocustódia para continuar usando seus USDC em outro aplicativo compatível, e pedir a info@ruma.live que seus dados de acesso sejam excluídos. É recomendável que não tenha Operações pendentes.

10.5. A RUMA pode modificar, pausar ou descontinuar a Plataforma, ou deixar de oferecê-la em algum país, avisando com antecedência razoável.

## 11. Dados pessoais

11.1. A RUMA trata os dados pessoais do Usuário conforme a Lei Orgânica de Proteção de Dados Pessoais do Equador e sua [Política de Privacidade](/legal/privacy), que faz parte destes Termos.

11.2. A RUMA não armazena dados pessoais dos Usuários em servidores próprios. Os dados de acesso são geridos pela Privy, a verificação de identidade é feita pela P2P.me e os dados bancários viajam criptografados diretamente ao Comerciante.

11.3. Esses terceiros tratam os dados segundo suas próprias políticas de privacidade, e alguns estão fora do Equador. A RUMA entrega informações às autoridades apenas quando a lei exige.

11.4. O Usuário pode exercer seus direitos de acesso, retificação, exclusão, oposição e portabilidade escrevendo para info@ruma.live. Alguns dados devem ser conservados por obrigações legais de prevenção à lavagem de dinheiro.

11.5. As transações em blockchain são públicas e permanentes. A RUMA não pode apagá-las.

11.6. A RUMA pode enviar ao Usuário avisos necessários do serviço, como alterações nestes Termos, alertas de segurança ou o status de uma Operação. A RUMA só enviará novidades ou promoções se o Usuário autorizar expressamente, e ele pode retirar essa autorização a qualquer momento.

## 12. Disposições finais

### Propriedade intelectual

12.1. A marca RUMA, seu logotipo, o design e o software da Plataforma pertencem à RUMA. É concedida ao Usuário uma licença limitada, pessoal, revogável e intransferível para usar a Plataforma segundo estes Termos.

### Alterações destes Termos

12.2. A RUMA pode modificar estes Termos. As alterações importantes serão avisadas na Plataforma ou por e-mail pelo menos 15 dias antes de entrarem em vigor. Se o Usuário continuar usando a Plataforma depois dessa data, entende-se que aceita as alterações. Se não concordar, pode deixar de usar a Plataforma.

### Lei aplicável e solução de conflitos

12.3. Estes Termos são regidos pelas leis da República do Equador.

12.4. Diante de qualquer reclamação, o Usuário deve primeiro escrever para info@ruma.live. A RUMA responderá em um prazo de 15 dias úteis.

12.5. Se não se chegar a um acordo, as partes podem recorrer à mediação em um centro de mediação de Guayaquil. Se a mediação não resolver o conflito, serão competentes os juízes de Guayaquil, sem prejuízo dos direitos que a lei reconhece ao Usuário como consumidor.

### Outras disposições

12.6. Se alguma cláusula for declarada inválida, as demais continuam vigentes.

12.7. O fato de a RUMA não exigir o cumprimento de uma cláusula em um dado momento não significa que renuncie a ela.

12.8. O Usuário não pode ceder seus direitos sob estes Termos sem autorização da RUMA.

### Contato

12.9. Suporte: info@ruma.live · Privacidade: info@ruma.live · Domicílio: Guayaquil.
`;
