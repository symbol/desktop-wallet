import {
    AggregateTransaction,
    AggregateTransactionCosignature,
    Deadline,
    Mosaic,
    MosaicId,
    NetworkType,
    PlainMessage,
    TransferTransaction,
    UInt64,
} from 'symbol-sdk';
import { account1, account2 } from '@MOCKS/Accounts';
import { SymbolLedger } from '@/core/utils/Ledger';

describe('core/utils/Ledger', () => {
    const createAggregate = (cosignatureCount: number): AggregateTransaction => {
        const innerTransactions = [1, 2].map((amount) =>
            TransferTransaction.create(
                Deadline.createFromDTO('1'),
                account2.address,
                [new Mosaic(new MosaicId('6BED913FA20223F8'), UInt64.fromUint(amount))],
                PlainMessage.create('hello'),
                NetworkType.TEST_NET,
            ).toAggregate(account1.publicAccount),
        );
        const cosignatures = Array.from(
            { length: cosignatureCount },
            () => new AggregateTransactionCosignature('C'.repeat(128), account2.publicAccount),
        );
        return AggregateTransaction.createBonded(
            Deadline.createFromDTO('1'),
            innerTransactions,
            NetworkType.TEST_NET,
            cosignatures,
            UInt64.fromUint(100),
        );
    };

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

    describe('getAggregateData()', () => {
        test('returns the data from the version byte to the end of the embedded transactions', () => {
            // Arrange:
            const rawPayload = createAggregate(0).serialize();

            // Act:
            const data = SymbolLedger.getAggregateData(rawPayload);

            // Assert:
            // without cosignatures, that is the whole payload after the signer public key
            expect(data).toEqual(rawPayload.slice(216));
        });

        test('leaves out the cosignatures', () => {
            // Arrange:
            const rawPayload = createAggregate(2).serialize();

            // Act:
            const data = SymbolLedger.getAggregateData(rawPayload);

            // Assert:
            expect(data).toEqual(createAggregate(0).serialize().slice(216));
        });

        test('refuses a payload that ends before the payload size', () => {
            // Arrange:
            // 150 bytes, the payload size is at bytes 160 to 163
            const rawPayload = createAggregate(0).serialize().slice(0, 300);

            // Act + Assert:
            expect(() => SymbolLedger.getAggregateData(rawPayload)).toThrow();
        });
    });

    describe('signCosignatureTransaction()', () => {
        const GET_VERSION_INSTRUCTION = 0x06;

        // Ledger transport mock which answers every request with the given app version
        const createLedgerWithAppVersion = (major: number, minor: number, patch: number) => {
            const versionResponse = Buffer.from([0x00, major, minor, patch, 0x90, 0x00]);
            const transport = {
                decorateAppAPIMethods: jest.fn(),
                send: jest.fn().mockResolvedValue(versionResponse),
            };
            return { ledger: new SymbolLedger(transport, 'XYM'), transport };
        };

        test('throws ledger_cosignature_not_supported_app and sends no transaction data when the app is older than 1.2.0', async () => {
            // Arrange:
            const { ledger, transport } = createLedgerWithAppVersion(1, 0, 9);
            const path = "m/44'/4343'/0'/0'/0'";
            const generationHash = 'A'.repeat(64);

            // Act:
            const cosignPromise = ledger.signCosignatureTransaction(path, createAggregate(1), generationHash, account2.publicKey, false);

            // Assert:
            await expect(cosignPromise).rejects.toEqual({ errorCode: 'ledger_cosignature_not_supported_app' });
            const sentInstructions = transport.send.mock.calls.map(([, instruction]) => instruction);
            expect(sentInstructions).toEqual([GET_VERSION_INSTRUCTION]);
        });
    });
});
