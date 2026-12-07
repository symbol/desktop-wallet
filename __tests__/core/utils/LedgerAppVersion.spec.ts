import { SymbolLedger } from '@/core/utils/Ledger';

// isAppSupported does not use symbol-sdk
jest.mock('symbol-sdk', () => ({}));

describe('core/utils/Ledger', () => {
    describe('isAppSupported()', () => {
        const createLedger = (major: number, minor: number, patch: number) => {
            // GET_VERSION response: flags byte, major, minor, patch, then the 0x9000 status word
            const transport = {
                decorateAppAPIMethods: jest.fn(),
                send: jest.fn(() => Promise.resolve(Buffer.from([0x00, major, minor, patch, 0x90, 0x00]))),
            };
            return new SymbolLedger(transport, 'XYM');
        };

        const runVersionTest = (version: [number, number, number], expectedSupported: boolean, expectedCosignatureSupported: boolean) => {
            test(`returns ${expectedSupported} for app version ${version.join('.')}`, async () => {
                // Arrange:
                const ledger = createLedger(...version);

                // Act:
                const isSupported = await ledger.isAppSupported();

                // Assert:
                expect(isSupported).toBe(expectedSupported);
            });

            test(`returns ${expectedCosignatureSupported} for a cosignature on app version ${version.join('.')}`, async () => {
                // Arrange:
                const ledger = createLedger(...version);

                // Act:
                const isSupported = await ledger.isAppSupported(true);

                // Assert:
                expect(isSupported).toBe(expectedCosignatureSupported);
            });
        };

        // older than 1.0.9
        runVersionTest([0, 9, 9], false, false);
        runVersionTest([1, 0, 0], false, false);
        runVersionTest([1, 0, 8], false, false);
        // from 1.0.9 (the last version for Nano S) to before 1.2.0: no cosignatures
        runVersionTest([1, 0, 9], true, false);
        runVersionTest([1, 0, 10], true, false);
        runVersionTest([1, 1, 0], true, false);
        runVersionTest([1, 1, 12], true, false);
        // 1.2.0 and newer
        runVersionTest([1, 2, 0], true, true);
        runVersionTest([1, 2, 1], true, true);
        runVersionTest([1, 3, 0], true, true);
        runVersionTest([2, 0, 0], true, true);
    });
});
