import { DerivationPathValidator } from '@/core/validation/validators';
import { SymbolLedger } from '@/core/utils/Ledger';
import TransportWebUSB from '@ledgerhq/hw-transport-webusb';
import { NetworkType } from 'symbol-sdk/dist/src/model/network/NetworkType';
const TransportNodeHid = window['TransportNodeHid'] && window['TransportNodeHid'].default;

export class LedgerService {
    private transport;

    /**
     * constructor
     * @param networkType network type
     */
    constructor(public readonly networkType: NetworkType) {}

    private async openTransport() {
        return TransportNodeHid ? await TransportNodeHid.open() : await TransportWebUSB.create();
    }

    private async closeTransport() {
        TransportNodeHid && this.transport && (await this.transport.close());
    }

    private formatError(error) {
        return error.statusCode || error.id ? { errorCode: error.statusCode || error.id } : error;
    }

    /**
     * @param cosignature true to check the version for a cosignature, which requires at least {@link SymbolLedger.COSIGNATURE_REQUEST_VERSION}
     */
    public async isAppSupported(cosignature: boolean = false) {
        try {
            this.transport = await this.openTransport();
            const symbolLedger = new SymbolLedger(this.transport, 'XYM');
            const result = await symbolLedger.isAppSupported(cosignature);
            return result;
        } catch (error) {
            throw this.formatError(error);
        } finally {
            await this.closeTransport();
        }
    }

    /**
     * Checks the Symbol app open on the connected Ledger device
     * @return isOutdated: the app is older than {@link SymbolLedger.COSIGNATURE_REQUEST_VERSION}; isNanoS: the device is a Ledger Nano S
     */
    public async getAppStatus(): Promise<{ isOutdated: boolean; isNanoS: boolean }> {
        try {
            this.transport = await this.openTransport();
            const symbolLedger = new SymbolLedger(this.transport, 'XYM');
            const isOutdated = !(await symbolLedger.isAppSupported(true));
            const isNanoS = this.transport.deviceModel?.id === 'nanoS';
            return { isOutdated, isNanoS };
        } catch (error) {
            throw this.formatError(error);
        } finally {
            await this.closeTransport();
        }
    }

    public async getAccount(path: string, display: boolean, isOptinLedgerWallet: boolean) {
        try {
            if (!DerivationPathValidator.validate(path, this.networkType)) {
                const errorMessage = 'Invalid derivation path: ' + path;
                throw new Error(errorMessage);
            }
            this.transport = await this.openTransport();
            const symbolLedger = new SymbolLedger(this.transport, 'XYM');
            const result = await symbolLedger.getAccount(path, this.networkType, display, false, isOptinLedgerWallet);
            return result;
        } catch (error) {
            throw this.formatError(error);
        } finally {
            await this.closeTransport();
        }
    }

    public async signTransaction(
        path: string,
        transferTransaction: any,
        networkGenerationHash: string,
        signerPublicKey: string,
        isOptinLedgerWallet: boolean,
    ) {
        try {
            if (!DerivationPathValidator.validate(path, this.networkType)) {
                const errorMessage = 'Invalid derivation path: ' + path;
                throw new Error(errorMessage);
            }
            this.transport = await this.openTransport();
            const symbolLedger = new SymbolLedger(this.transport, 'XYM');
            const result = await symbolLedger.signTransaction(
                path,
                transferTransaction,
                networkGenerationHash,
                signerPublicKey,
                isOptinLedgerWallet,
            );
            return result;
        } catch (error) {
            throw this.formatError(error);
        } finally {
            await this.closeTransport();
        }
    }

    public async signCosignatureTransaction(
        path: string,
        cosignatureTransaction: any,
        networkGenerationHash: string,
        signerPublicKey: string,
        isOptinLedgerWallet: boolean,
    ) {
        try {
            if (!DerivationPathValidator.validate(path, this.networkType)) {
                const errorMessage = 'Invalid derivation path: ' + path;
                throw new Error(errorMessage);
            }
            this.transport = await this.openTransport();
            const symbolLedger = new SymbolLedger(this.transport, 'XYM');
            const result = await symbolLedger.signCosignatureTransaction(
                path,
                cosignatureTransaction,
                networkGenerationHash,
                signerPublicKey,
                isOptinLedgerWallet,
            );
            return result;
        } catch (error) {
            throw this.formatError(error);
        } finally {
            await this.closeTransport();
        }
    }
}
