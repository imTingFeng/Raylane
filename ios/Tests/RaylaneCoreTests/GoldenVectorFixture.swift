import CryptoKit
import Foundation
@testable import RaylaneCore

/// Cross-language Track 0 golden vectors mirrored from `packages/surface-bridge/src/remote.test.ts`.
enum GoldenVector {
    static let hostPrivateScalar = Data(repeating: 0x11, count: 32)
    static let clientPrivateScalar = Data(repeating: 0x22, count: 32)
    static let identityPrivateScalar = Data(repeating: 0x33, count: 32)

    static let hostKey =
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEAhfmF_C2RDkoJ4-WmZ5pojpPLBUr321s32bluAKC1O0ZSn3ry5dxLS3aPKhaqHZaVvRfx1hZllLyiXxlMG5XlA"
    static let clientKey =
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1lqTl3yqPRsIGFL_V6eeRl8WYFdzBLrq1QXdOkhYnPNQGF6JU3LfYiHqOhN1V-Rz_dtnVfBb1QfDxTP86ckShQ"
    static let deviceKey =
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEUadYCDOJjqGxg8vXNQpAmQeMbvHB4Y6XDNdoMDXyXn0BEFInErC1p8_wgWhUhphKlOaDHtrEbnNg-p2DSnqBoQ"
    static let signingKey = "MCowBQYDK2VwAyEAu5S8y2b6A7k4D1r8T3v0X5z9N2q6W4e1R7y3U8i0O2M"
    static let inviteCode = "raylane-pair-golden-code-v1"
    static let deviceId = "11111111-2222-4333-8444-555555555555"
    static let expiresAt: UInt64 = 1_760_000_060_000

    static let sharedSecretHex = "ccfc261f58193c98ca4ad4a53bbac6f0ee29bc4d48438090446908622ca79af6"
    static let transcriptDigestHex = "19d7da6811f101313c85b1cf24c9bf3de191ff3886be24f8707e565b6a27d3bc"
    static let saltHex = "f79173c0f77cc90c5c69952d6cffbcdb7faf23e6df80d39a25efb5f03926138f"
    static let toHostHex = "ec43558471be2f04361fde33e3b638312b1d3f55b495426175065a72cc43d8c8"
    static let toClientHex = "4713faa8a0520eed8dd8be49c9955268c5434e3ba0e6f4fa88bfb3f0e36af3d8"
    static let sasBitsHex = "9b477f48"
    static let sas = "154120"

    static let pairProofIv = Data([
        0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b,
    ])
    static let pairProof = "AAECAwQFBgcICQoLVjC9WlriDFiNBFCmCbGRqA"

    static let reqTime: UInt64 = 1_760_000_000_000
    static let reqTimeBeHex = "00000199c82cc000"
    static let reqIv = Data([
        0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1b,
    ])
    static let reqNonce = "EBESExQVFhcYGRob"
    static let reqAadJson =
        #"["raylane.req.v1","11111111-2222-4333-8444-555555555555","EBESExQVFhcYGRob",1760000000000]"#
    static let reqAadHex =
        "5b227261796c616e652e7265712e7631222c2231313131313131312d323232322d343333332d383434342d353535353535353535353535222c2245424553457851564668635947526f62222c313736303030303030303030305d"
    static let reqPlaintext = Data(#"{"op":"ping","params":{"seq":1}}"#.utf8)
    static let reqBody = "1Aj4cn8XtTieEyajfL04w5h3VOrIUepXA0NkP4XDKUmgormlPiCL0vcIROkvCJ36"
    static let reqProof =
        "bk-brpqL8WJLJeooVDfSd7cw_jy-BVTHoryaSw0rTtu2O7OwBpU5Bd2KR8yRUYQqtIrV1MEIrQoLr5ecF6Qbcg"

    static let replyIv = Data([
        0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x2b,
    ])
    static let replyIvB64u = "ICEiIyQlJicoKSor"
    static let replyAadJson =
        #"["raylane.reply.v1","raylane.req.v1","11111111-2222-4333-8444-555555555555","EBESExQVFhcYGRob",1760000000000]"#
    static let replyAadHex =
        "5b227261796c616e652e7265706c792e7631222c227261796c616e652e7265712e7631222c2231313131313131312d323232322d343333332d383434342d353535353535353535353535222c2245424553457851564668635947526f62222c313736303030303030303030305d"
    static let replyPlaintext = Data(#"{"ok":true,"seq":1}"#.utf8)
    static let replyBody = "JwP__oq3fQBSIpPJYjkg_gc5nkljbDrJDL-i6g-dqSeFVuI"

    static let frameC1Hex =
        "c131313131313131312d323232322d343333332d383434342d35353535353535353535353500000199c82cc000101112131415161718191a1b6e4f9bae9a8bf1624b25ea285437d277b730fe3cbe0554c7a2bc9a4b0d2b4edbb63bb3b006953905dd8a47cc9151842ab48ad5d4c108ad0a0baf979c17a41b72d408f8727f17b5389e1326a37cbd38c3987754eac851ea570343643f85c32949a0a2b9a53e208bd2f70844e92f089dfa"
    static let frameC2Hex =
        "c2202122232425262728292a2b2703fffe8ab77d00522293c9623920fe07399e49636c3ac90cbfa2ea0f9da9278556e2"

    static var invite: RemoteInvite {
        RemoteInvite(
            code: inviteCode,
            hostKey: hostKey,
            signingKey: signingKey,
            expiresAt: expiresAt
        )
    }

    static var wireRequest: RemoteRequest {
        RemoteRequest(
            kind: "req",
            deviceId: deviceId,
            nonce: reqNonce,
            time: reqTime,
            body: reqBody,
            proof: reqProof
        )
    }

    static var wireReply: RemoteReply {
        RemoteReply(iv: replyIvB64u, body: replyBody)
    }

    static func hexToData(_ hex: String) -> Data {
        var bytes = Data()
        bytes.reserveCapacity(hex.count / 2)
        var index = hex.startIndex
        while index < hex.endIndex {
            let next = hex.index(index, offsetBy: 2)
            let byte = UInt8(hex[index..<next], radix: 16)!
            bytes.append(byte)
            index = next
        }
        return bytes
    }

    static func dataToHex(_ data: Data) -> String {
        data.map { byte in
            let hex = String(byte, radix: 16, uppercase: false)
            return hex.count == 1 ? "0" + hex : hex
        }.joined()
    }
}
