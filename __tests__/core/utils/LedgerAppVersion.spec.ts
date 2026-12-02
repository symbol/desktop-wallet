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

        const runVersionTest = (version: [number, number, number], expectedSupported: boolean) => {
            test(`returns ${expectedSupported} for app version ${version.join('.')}`, async () => {
                // Arrange:
                const ledger = createLedger(...version);

                // Act:
                const isSupported = await ledger.isAppSupported();

                // Assert:
                expect(isSupported).toBe(expectedSupported);
            });
        };

        // older than 1.2.0
        runVersionTest([0, 9, 9], false);
        runVersionTest([1, 0, 0], false);
        runVersionTest([1, 1, 11], false);
        runVersionTest([1, 1, 12], false);
        // 1.2.0 and newer
        runVersionTest([1, 2, 0], true);
        runVersionTest([1, 2, 1], true);
        runVersionTest([1, 3, 0], true);
        runVersionTest([2, 0, 0], true);
    });
});
