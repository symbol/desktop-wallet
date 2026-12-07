/*
 * (C) Symbol Contributors 2021
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and limitations under the License.
 *
 */
// internal dependencies
import * as BIPPath from 'bip32-path';
// configuration
import { Transaction, SignedTransaction, Convert, CosignatureSignedTransaction, AggregateTransaction } from 'symbol-sdk';

export type AppVersion = { majorVersion: number; minorVersion: number; patchVersion: number };

const CLA_FIELD = 0xe0;

/**
 * Compares two app versions: the first part that differs decides, major, then minor, then patch
 * @return a negative number if a is older than b, 0 if they are equal, a positive number if a is newer
 */
const compareVersions = (a: AppVersion, b: AppVersion): number =>
    a.majorVersion - b.majorVersion || a.minorVersion - b.minorVersion || a.patchVersion - b.patchVersion;

/**
 * Symbol's API
 *
 * @example
 * import { SymbolLedger } from '@/core/utils/Ledger'
 * const sym = new SymbolLedger();
 "44'/4343'/account'/change/accountIndex"
 */

export class SymbolLedger {
    /** Minimum supported Symbol app version: 1.0.9, the last version for Nano S */
    public static readonly MIN_VERSION: AppVersion = { majorVersion: 1, minorVersion: 0, patchVersion: 9 };
    /**
     * First Symbol app version with the cosignature request (P1 bit 0x02). Older versions sign a cosignature
     * hash given by the wallet without checking it, so cosignatures require this version.
     */
    public static readonly COSIGNATURE_REQUEST_VERSION: AppVersion = { majorVersion: 1, minorVersion: 2, patchVersion: 0 };

    private static isCosignatureRequestSupported(appVersion: AppVersion): boolean {
        return compareVersions(appVersion, SymbolLedger.COSIGNATURE_REQUEST_VERSION) >= 0;
    }

    transport: any;

    constructor(transport: any, scrambleKey: string) {
        this.transport = transport;
        transport.decorateAppAPIMethods(
            this,
            ['isAppSupported', 'getAccount', 'signTransaction', 'signCosignatureTransaction'],
            scrambleKey,
        );
    }
    /**
     * Return true if the Symbol app version is at least {@link SymbolLedger.MIN_VERSION}; for a cosignature,
     * at least {@link SymbolLedger.COSIGNATURE_REQUEST_VERSION}
     * @param cosignature true to check the version for a cosignature
     * @return {boolean}
     */
    public async isAppSupported(cosignature: boolean = false) {
        const appVersion = await this.getAppVersion();
        return cosignature
            ? SymbolLedger.isCosignatureRequestSupported(appVersion)
            : compareVersions(appVersion, SymbolLedger.MIN_VERSION) >= 0;
    }

    /**
     * Get Symbol app version on Ledger device

     * @return an object contain major, minor, patch version of the Symbol app on Ledger device
     */
    private async getAppVersion(): Promise<AppVersion> {
        // APDU fields configuration
        const apdu = {
            cla: 0xe0,
            ins: 0x06,
            p1: 0x00,
            p2: 0x00,
            data: Buffer.alloc(1, 0x00, 'hex'),
        };
        // Response from Ledger
        const response = await this.transport.send(apdu.cla, apdu.ins, apdu.p1, apdu.p2, apdu.data);
        // The version parts are bytes of the response, so numbers
        const result = {
            majorVersion: 0,
            minorVersion: 0,
            patchVersion: 0,
        };
        result.majorVersion = response[1];
        result.minorVersion = response[2];
        result.patchVersion = response[3];
        return result;
    }

    /**
     * get Symbol's address for a given BIP 44 path from the Ledger
     *
     * @param path a path in BIP 44 format
     * @param display optionally enable or not the display
     * @param chainCode optionally enable or not the chainCode request
     * @param isOptinSymbolWallet if Opt-in Symbol wallet uses curve Secp256K1 else uses curve Ed25519
     * @return an object with a publicKey and (optionally) chainCode
     */
    async getAccount(path: string, networkType: number, display: boolean, chainCode: boolean, isOptinLedgerWallet: boolean) {
        const GET_ACCOUNT_INS_FIELD = 0x02;

        const bipPath = BIPPath.fromString(path).toPathArray();
        const curveMask = isOptinLedgerWallet ? 0x40 : 0x80;

        // APDU fields configuration
        const apdu = {
            cla: CLA_FIELD,
            ins: GET_ACCOUNT_INS_FIELD,
            p1: display ? 0x01 : 0x00,
            p2: curveMask | (chainCode ? 0x01 : 0x00),
            data: Buffer.alloc(1 + bipPath.length * 4 + 1),
        };

        apdu.data.writeInt8(bipPath.length, 0);
        bipPath.forEach((segment, index) => {
            apdu.data.writeUInt32BE(segment, 1 + index * 4);
        });
        apdu.data.writeUInt8(networkType, 1 + bipPath.length * 4);

        // Response from Ledger
        const response = await this.transport.send(apdu.cla, apdu.ins, apdu.p1, apdu.p2, apdu.data);
        const result = {
            publicKey: '',
        };

        const publicKeyLength = response[0];
        if (publicKeyLength !== 32) {
            throw { statusCode: 27264 };
        }
        result.publicKey = response.slice(1, 1 + publicKeyLength).toString('hex');
        return result;
    }

    /**
     * sign a Symbol transaction by account on Ledger at given BIP 44 path
     *
     * @param path a path in BIP 44 format
     * @param transaction a transaction needs to be signed
     * @param networkGenerationHash the network generation hash of block 1
     * @param signerPublicKey the public key of signer
     * @param isOptinSymbolWallet if Opt-in Symbol wallet uses curve Secp256K1 else uses curve Ed25519
     * @return a signed Transaction which is signed by account at path on Ledger
     */
    public async signTransaction(
        path: string,
        transaction: any,
        networkGenerationHash: string,
        signerPublicKey: string,
        isOptinLedgerWallet: boolean,
    ) {
        const rawPayload = transaction.serialize();
        const signingBytes = networkGenerationHash + rawPayload.slice(216);
        const rawTx = Buffer.from(signingBytes, 'hex');
        const response = await this.ledgerMessageHandler(path, rawTx, false, isOptinLedgerWallet);
        // Response from Ledger
        const h = response.toString('hex');
        const signature = h.slice(0, 128);
        const payload = rawPayload.slice(0, 16) + signature + signerPublicKey + rawPayload.slice(16 + 128 + 64, rawPayload.length);
        const generationHashBytes = Array.from(Convert.hexToUint8(networkGenerationHash));
        const transactionHash = Transaction.createTransactionHash(payload, generationHashBytes);
        const signedTransaction = new SignedTransaction(
            payload,
            transactionHash,
            signerPublicKey,
            transaction.type,
            transaction.networkType,
        );
        return signedTransaction;
    }

    /**
     * The aggregate data from the version byte (offset 108) to the end of the embedded transactions,
     * without the cosignatures that follow: the device does not read them, and each adds 104 bytes.
     * The header ends at offset 168, after the payload size (uint32 at offset 160) and 4 reserved bytes.
     *
     * @param rawPayload a serialized aggregate transaction (hex)
     * @return the aggregate data (hex)
     */
    public static getAggregateData(rawPayload: string): string {
        const payloadSize = Buffer.from(rawPayload, 'hex').readUInt32LE(160);
        return rawPayload.slice(108 * 2, (168 + payloadSize) * 2);
    }

    /**
     * sign a Symbol Cosignature transaction with a given BIP 44 path
     *
     * @param path a path in BIP 44 format
     * @param cosignatureTransaction a cosinature transaction needs to be signed
     * @param networkGenerationHash the network generation hash of block 1
     * @param signerPublicKey the public key of signer
     * @param isOptinSymbolWallet if Opt-in Symbol wallet uses curve Secp256K1 else uses curve Ed25519
     * @return a Signed Cosignature Transaction which is signed by account at path on Ledger
     */
    public async signCosignatureTransaction(
        path: string,
        cosignatureTransaction: AggregateTransaction,
        networkGenerationHash: string,
        signerPublicKey: string,
        isOptinSymbolWallet: boolean,
    ) {
        // Apps older than COSIGNATURE_REQUEST_VERSION would take the initiator signature as a hash to sign: send it nothing
        if (!SymbolLedger.isCosignatureRequestSupported(await this.getAppVersion())) {
            throw { errorCode: 'ledger_cosignature_not_supported_app' };
        }
        // Cosignature request (P1 bit 0x02 on the first SIGN packet): the initiator signature (64 bytes),
        // the initiator public key (32 bytes), then the aggregate signing data, which starts with the network
        // generation hash. The device checks the aggregate, computes its hash and signs that hash.
        const rawPayload = cosignatureTransaction.serialize();
        const initiatorSignature = rawPayload.slice(16, 144);
        const initiatorPublicKey = rawPayload.slice(144, 208);
        const signingBytes = initiatorSignature + initiatorPublicKey + networkGenerationHash + SymbolLedger.getAggregateData(rawPayload);
        const rawTx = Buffer.from(signingBytes, 'hex');
        const response = await this.ledgerMessageHandler(path, rawTx, false, isOptinSymbolWallet, true);
        // Response from Ledger
        const h = response.toString('hex');
        const signature = h.slice(0, 128);
        const cosignatureSignedTransaction = new CosignatureSignedTransaction(
            cosignatureTransaction.transactionInfo.hash,
            signature,
            signerPublicKey,
        );
        return cosignatureSignedTransaction;
    }

    /**
     * handle sending and receiving packages between Ledger and Wallet
     * @param path a path in BIP 44 format
     * @param rawTx a raw payload transaction hex string
     * @param chainCode optionally enable or not the chainCode request
     * @param isOptinSymbolWallet if Opt-in Symbol wallet uses curve Secp256K1 else uses curve Ed25519
     * @param cosign true for a cosignature request (sets P1 bit 0x02 on the first packet)
     * @returns respond package from Ledger
     */
    private async ledgerMessageHandler(
        path: string,
        rawTx: Buffer,
        chainCode: boolean,
        isOptinSymbolWallet: boolean,
        cosign: boolean = false,
    ) {
        const TX_INS_FIELD = 0x04;
        const P1_MASK_ORDER = 0x01; // set on every packet but the first
        const P1_MASK_COSIGN = 0x02; // set on the first packet of a cosignature request
        const P1_MASK_MORE = 0x80; // set when more packets follow
        const MAX_CHUNK_SIZE = 255;
        const CONTINUE_SENDING = '0x9000';

        const curveMask = isOptinSymbolWallet ? 0x40 : 0x80;
        const bipPath = BIPPath.fromString(path).toPathArray();
        const apduArray = [];
        let offset = 0;

        while (offset !== rawTx.length) {
            const maxChunkSize = offset === 0 ? MAX_CHUNK_SIZE - 1 - bipPath.length * 4 : MAX_CHUNK_SIZE;
            const chunkSize = offset + maxChunkSize > rawTx.length ? rawTx.length - offset : maxChunkSize;
            // A full chunk can still be the last one: "more" depends on the data left, not on the chunk size
            const isLastPacket = offset + chunkSize === rawTx.length;
            // APDU fields configuration
            const apdu = {
                cla: CLA_FIELD,
                ins: TX_INS_FIELD,
                p1: (offset === 0 ? (cosign ? P1_MASK_COSIGN : 0x00) : P1_MASK_ORDER) | (isLastPacket ? 0x00 : P1_MASK_MORE),
                p2: curveMask | (chainCode ? 0x01 : 0x00),
                data: offset === 0 ? Buffer.alloc(1 + bipPath.length * 4 + chunkSize) : Buffer.alloc(chunkSize),
            };

            if (offset === 0) {
                apdu.data.writeInt8(bipPath.length, 0);
                bipPath.forEach((segment, index) => {
                    apdu.data.writeUInt32BE(segment, 1 + index * 4);
                });
                rawTx.copy(apdu.data, 1 + bipPath.length * 4, offset, offset + chunkSize);
            } else {
                rawTx.copy(apdu.data, 0, offset, offset + chunkSize);
            }
            apduArray.push(apdu);
            offset += chunkSize;
        }
        let response = Buffer.alloc(0);
        for (const apdu of apduArray) {
            response = await this.transport.send(apdu.cla, apdu.ins, apdu.p1, apdu.p2, apdu.data);
        }

        if (response.toString() != CONTINUE_SENDING) {
            return response;
        }
    }
}
