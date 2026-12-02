import { test, assert, newMockEvent, describe, createMockedFunction, clearStore } from 'matchstick-as/assembly/index'
import { ethereum, Address, BigInt, Bytes } from '@graphprotocol/graph-ts'
import { handleTokenListed, handleListingContractUpdated } from '../src/auto-listings-registry'
import {
  TokenListed as TokenListedEvent,
  ListingContractUpdated as ListingContractUpdatedEvent
} from '../src/types/AutoListingsRegistry/AutoListingsRegistry'
import { fetchTokenInConverter } from '../src/utils/token'
import { ADDRESS_ZERO, TOKEN_CONVERTER_ADDRESS } from '../src/utils/constants'
import { Token, AutoListing } from '../src/types/schema'

const AUTOLISTING_ADDR = '0x00000000000000000000000000000000000000a1'
const OWNER_ADDR = '0x00000000000000000000000000000000000000b2'
const D223_ORIGIN_ERC223 = '0x0000000000000000000000000000000000002230'
const D223_WRAPPER_ERC20 = '0x0000000000000000000000000000000000000200'
const ERC20_ORIGIN = '0x0000000000000000000000000000000000000300'
const ERC223_WRAPPER = '0x0000000000000000000000000000000000003223'
const UNCONVERTED_ERC20 = '0x0000000000000000000000000000000000000400'

function mockConverterLookups(): void {
  const converter = Address.fromString(TOKEN_CONVERTER_ADDRESS)
  const zero = Address.fromString(ADDRESS_ZERO)
  const d223Wrapper = Address.fromString(D223_WRAPPER_ERC20)
  const d223Origin = Address.fromString(D223_ORIGIN_ERC223)
  const erc20Origin = Address.fromString(ERC20_ORIGIN)
  const erc223Wrapper = Address.fromString(ERC223_WRAPPER)
  const unconverted = Address.fromString(UNCONVERTED_ERC20)

  // ERC-223 origin token (e.g. D223) queried via its ERC-20 wrapper
  createMockedFunction(converter, 'getERC223WrapperFor', 'getERC223WrapperFor(address):(address)')
    .withArgs([ethereum.Value.fromAddress(d223Wrapper)])
    .returns([ethereum.Value.fromAddress(zero)])
  createMockedFunction(converter, 'getERC223OriginFor', 'getERC223OriginFor(address):(address)')
    .withArgs([ethereum.Value.fromAddress(d223Wrapper)])
    .returns([ethereum.Value.fromAddress(d223Origin)])
  createMockedFunction(converter, 'getERC20WrapperFor', 'getERC20WrapperFor(address):(address)')
    .withArgs([ethereum.Value.fromAddress(d223Wrapper)])
    .returns([ethereum.Value.fromAddress(zero)])
  createMockedFunction(converter, 'isWrapper', 'isWrapper(address):(bool)')
    .withArgs([ethereum.Value.fromAddress(d223Wrapper)])
    .returns([ethereum.Value.fromBoolean(true)])

  // ERC-20 origin token with an ERC-223 wrapper
  createMockedFunction(converter, 'getERC223WrapperFor', 'getERC223WrapperFor(address):(address)')
    .withArgs([ethereum.Value.fromAddress(erc20Origin)])
    .returns([ethereum.Value.fromAddress(erc223Wrapper)])

  // Unconverted token
  createMockedFunction(converter, 'getERC223WrapperFor', 'getERC223WrapperFor(address):(address)')
    .withArgs([ethereum.Value.fromAddress(unconverted)])
    .returns([ethereum.Value.fromAddress(zero)])
  createMockedFunction(converter, 'getERC223OriginFor', 'getERC223OriginFor(address):(address)')
    .withArgs([ethereum.Value.fromAddress(unconverted)])
    .returns([ethereum.Value.fromAddress(zero)])
  createMockedFunction(converter, 'getERC20WrapperFor', 'getERC20WrapperFor(address):(address)')
    .withArgs([ethereum.Value.fromAddress(unconverted)])
    .returns([ethereum.Value.fromAddress(zero)])
}

function mockTokenMetadata(addr: string): void {
  const a = Address.fromString(addr)
  createMockedFunction(a, 'symbol', 'symbol():(string)').returns([ethereum.Value.fromString('D223')])
  createMockedFunction(a, 'name', 'name():(string)').returns([ethereum.Value.fromString('Dex223')])
  createMockedFunction(a, 'decimals', 'decimals():(uint32)').returns([ethereum.Value.fromI32(18)])
}

function emitTokenListed(listedBy: string, erc20: string, erc223: string, ts: i32): void {
  const ev = newMockEvent()
  const params = [
    new ethereum.EventParam('_listedBy', ethereum.Value.fromAddress(Address.fromString(listedBy))),
    new ethereum.EventParam('_tokenERC20', ethereum.Value.fromAddress(Address.fromString(erc20))),
    new ethereum.EventParam('_tokenERC223', ethereum.Value.fromAddress(Address.fromString(erc223)))
  ]
  const typed = new TokenListedEvent(
    ev.address, ev.logIndex, ev.transactionLogIndex, ev.logType,
    ev.block, ev.transaction, params, ev.receipt
  )
  typed.block.timestamp = BigInt.fromI32(ts)
  handleTokenListed(typed)
}

describe('Regression: duplicate TokenListed & fetchTokenInConverter', () => {
  test('handleTokenListed ignores duplicate listings without inflating counters', () => {
    clearStore()
    mockConverterLookups()
    mockTokenMetadata(D223_WRAPPER_ERC20)
    mockTokenMetadata(D223_ORIGIN_ERC223)

    createMockedFunction(Address.fromString(AUTOLISTING_ADDR), 'name', 'name():(string)')
      .returns([ethereum.Value.fromString('TestList')])

    const ev = newMockEvent()
    const updateEv = new ListingContractUpdatedEvent(
      ev.address, ev.logIndex, ev.transactionLogIndex, ev.logType, ev.block, ev.transaction,
      [
        new ethereum.EventParam('_autolisting', ethereum.Value.fromAddress(Address.fromString(AUTOLISTING_ADDR))),
        new ethereum.EventParam('_owner', ethereum.Value.fromAddress(Address.fromString(OWNER_ADDR))),
        new ethereum.EventParam('_url', ethereum.Value.fromString('https://example.com')),
        new ethereum.EventParam('_metadata', ethereum.Value.fromBytes(Bytes.fromHexString('0x1234')))
      ],
      ev.receipt
    )
    updateEv.block.timestamp = BigInt.fromI32(1000)
    handleListingContractUpdated(updateEv)

    emitTokenListed(AUTOLISTING_ADDR, D223_WRAPPER_ERC20, D223_ORIGIN_ERC223, 1001)
    emitTokenListed(AUTOLISTING_ADDR, D223_WRAPPER_ERC20, D223_ORIGIN_ERC223, 1002)
    emitTokenListed(AUTOLISTING_ADDR, D223_WRAPPER_ERC20, D223_ORIGIN_ERC223, 1003)

    const token = Token.load(D223_WRAPPER_ERC20 + '-' + D223_ORIGIN_ERC223)!
    const list = AutoListing.load(AUTOLISTING_ADDR)!

    assert.stringEquals(token.numberAdditions.toString(), '1')
    assert.stringEquals(list.totalTokens.toString(), '1')
    assert.entityCount('TokenListed', 1)
    assert.booleanEquals(token.inConverter, true)
  })

  test('fetchTokenInConverter detects ERC-223 origin wrappers, ERC-20 origins, and unconverted tokens', () => {
    clearStore()
    mockConverterLookups()

    assert.booleanEquals(fetchTokenInConverter(Address.fromString(D223_WRAPPER_ERC20)), true)
    assert.booleanEquals(fetchTokenInConverter(Address.fromString(ERC20_ORIGIN)), true)
    assert.booleanEquals(fetchTokenInConverter(Address.fromString(UNCONVERTED_ERC20)), false)
  })
})
