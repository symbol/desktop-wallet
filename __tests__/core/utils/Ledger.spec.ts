import { SymbolLedger } from '@/core/utils/Ledger';

// ledgerMessageHandler does not use symbol-sdk
jest.mock('symbol-sdk', () => ({}));

describe('core/utils/Ledger', () => {
    describe('ledgerMessageHandler()', () => {
        // 5 levels: the first packet holds 1 + 5 * 4 bytes of path and up to 234 bytes of data
        const path = "m/44'/4343'/0'/0'/0'";
        const pathPrefixSize = 1 + 5 * 4;
        const firstChunkSize = 255 - pathPrefixSize;
        const signatureResponse = Buffer.concat([Buffer.alloc(64, 0xab), Buffer.from('9000', 'hex')]);

        const createLedger = () => {
            const transport = {
                decorateAppAPIMethods: jest.fn(),
                // send(cla, ins, p1, p2, data): 0x9000 while more packets follow, then the signature
                send: jest.fn<Promise<Buffer>, [number, number, number, number, Buffer]>((...[, , p1]) =>
                    Promise.resolve(p1 & 0x80 ? Buffer.from('9000', 'hex') : signatureResponse),
                ),
            };
            return { ledger: new SymbolLedger(transport, 'XYM'), transport };
        };

        const sendData = async (dataSize: number) => {
            // Arrange:
            const { ledger, transport } = createLedger();
            const rawTx = Buffer.from(Array.from({ length: dataSize }, (_, index) => index % 256));

            // Act:
            const response = await (ledger as any).ledgerMessageHandler(path, rawTx, false, false);

            // Assert: the packets carry the data in order, and the response is the reply to the last one
            const packets = transport.send.mock.calls.map(([cla, ins, p1, p2, data]) => ({ cla, ins, p1, p2, data }));
            const sentData = Buffer.concat(packets.map((packet, index) => (index === 0 ? packet.data.slice(pathPrefixSize) : packet.data)));
            expect(sentData).toEqual(rawTx);
            expect(response).toEqual(signatureResponse);
            return packets.map((packet) => packet.p1);
        };

        const runP1Test = (description: string, dataSize: number, expectedP1: number[]) => {
            test(`sets the order and more flags when ${description} (${dataSize} bytes)`, async () => {
                // Act:
                const p1 = await sendData(dataSize);

                // Assert:
                expect(p1).toEqual(expectedP1);
            });
        };

        runP1Test('the data fits in the first packet with room left', 100, [0x00]);
        runP1Test('the data fills the first packet exactly', firstChunkSize, [0x00]);
        runP1Test('one byte goes to a second packet', firstChunkSize + 1, [0x80, 0x01]);
        runP1Test('the data fills two packets exactly', firstChunkSize + 255, [0x80, 0x01]);
        runP1Test('one byte goes to a third packet', firstChunkSize + 255 + 1, [0x80, 0x81, 0x01]);
        runP1Test('the data fills three packets exactly', firstChunkSize + 2 * 255, [0x80, 0x81, 0x01]);
    });
});
