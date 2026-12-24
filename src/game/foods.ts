// Hand-painted style food palette. `top` is also the fallback tint when no painted texture exists.
export interface FoodStyle {
  top: string;
  side: string;
  label: string;
}

export const FOODS: Record<string, FoodStyle> = {
  tamago: { top: '#ffd35c', side: '#e0a21f', label: '玉子烧' },
  salmon: { top: '#ff9b6a', side: '#d8653a', label: '三文鱼' },
  shrimp: { top: '#ffb5a6', side: '#df7c6c', label: '虾' },
  rice: { top: '#fffaf0', side: '#d8ccb4', label: '米饭' },
  nori: { top: '#35503a', side: '#203324', label: '海苔' },
  cucumber: { top: '#a6d96e', side: '#5f9a3c', label: '黄瓜' },
  tomato: { top: '#ff6f58', side: '#c53f2d', label: '番茄' },
  carrot: { top: '#ffa94d', side: '#cc7220', label: '胡萝卜' },
  broccoli: { top: '#5a9a50', side: '#35653a', label: '西兰花' },
  cheese: { top: '#ffd24d', side: '#d9a520', label: '芝士' },
  corn: { top: '#ffe066', side: '#d2a900', label: '玉米' },
  sausage: { top: '#ec8a73', side: '#b5543f', label: '香肠' },
  fishcake: { top: '#fff3f0', side: '#e58a8a', label: '鱼板' },
};

export function foodOf(name: string): FoodStyle {
  return FOODS[name] ?? { top: '#e9c9a0', side: '#b9926a', label: name };
}
