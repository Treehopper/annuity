/**
 * Ionicons stand-in that renders its name, e.g. "[close]":
 *
 *   jest.mock('@expo/vector-icons/Ionicons', () => jest.requireActual('@/test-utils/ioniconsMock'));
 */
import { Text } from 'react-native';

export default function Icon({ name }: { name: string }) {
  return <Text>{`[${name}]`}</Text>;
}
