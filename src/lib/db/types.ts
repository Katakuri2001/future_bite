
export type UserRole =
  | "admin"
  | "manager"
  | "kitchen"
  | "waiter"
  | "host"
  | "cashier"
  | "customer";

export interface DbUser {
  id: string;
  branch_id: string;
  email: string;
  password_hash: string;
  first_name: string;
  last_name: string;
  name: string;
  role: UserRole;
  phone: string;
  is_active: number;
  points: number;
  created_at: string;
}

export interface SafeUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  phone: string;
  createdAt: string;
}

export interface DbReservation {
  id: string;
  confirmation_code: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  date: string;
  time: string;
  party_size: number;
  table_number: number;
  experience: string;
  special_requests: string;
  status: string;
  created_at: string;
}

export interface DbOrderItem {
  id: string;
  order_id: string;
  menu_item_id: string;
  name: string;
  quantity: number;
  price: number;
  variants: string;
  addons: string;
  special_instructions: string;
  status: string;
}

export interface DbOrder {
  id: string;
  order_number: string;
  table_number: number;
  subtotal: number;
  tax: number;
  service_charge: number;
  total: number;
  status: string;
  payment_status: string;
  special_instructions: string;
  created_at: string;
  updated_at: string;
  items?: DbOrderItem[];
}

export interface DbDish {
  id: string;
  category_id: string;
  name: string;
  slug: string;
  description: string;
  price: number;
  image_url: string;
  ingredients: string;
  allergens: string;
  dietary: string;
  is_available: number;
  is_featured: number;
  preparation_time: number;
}

export interface DbTable {
  id: string;
  number: string | number;
  capacity: number;
  experience: string;
  status: string;
  location: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DbKitchenOrder {
  id: string;
  order_id: string;
  order_number: string;
  table_number: number;
  priority: string;
  status: string;
  elapsed: number;
  created_at: string;
  items?: DbOrderItem[];
}

export interface SessionRecord {
  userId: string;
  role: string;
  email: string;
  name: string;
  expiresAt: string;
}


export interface SessionRow {
  token: string;
  user_id: string;
  expires_at: string;
}

export interface DbCoupon {
  id: string;
  user_id: string;
  code: string;
  amount: number;
  used: number;
  is_used?: number;
  created_at: string;
  used_at?: string | null;
}

export interface DbGiftCard {
  id: string;
  branch_id?: string;
  code: string;
  initial_amount: number;
  balance: number;
  purchaser_name?: string | null;
  purchaser_email?: string | null;
  note?: string | null;
  status: string;
  created_by?: string | null;
  created_at: string;
  updated_at?: string;
  redeemed_at?: string | null;
}

export interface DbGiftCardEvent {
  id: string;
  branch_id?: string;
  gift_card_id: string;
  event_type: string;
  amount: number;
  receipt_id?: string | null;
  note?: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface DbReceiptRow {
  id: string;
  branch_id?: string;
  order_id?: string | null;
  receipt_number: string;
  subtotal: number;
  discount: number;
  tax: number;
  service_charge: number;
  total: number;
  payment_method: string;
  status: string;
  customer_name?: string | null;
  cashier_name?: string | null;
  notes?: string | null;
  coupon_code?: string | null;
  created_at: string;
  voided_at?: string | null;
  void_reason?: string | null;
}

export interface DbPaymentRow {
  id: string;
  receipt_id: string;
  amount: number;
  method: string;
  created_by?: string | null;
  created_at: string;
}

export interface DbWaitlistRow {
  id: string;
  customer_name: string;
  customer_phone: string;
  party_size: number;
  notes?: string | null;
  status: string;
  quoted_minutes: number;
  created_at: string;
  seated_at?: string | null;
  cancelled_at?: string | null;
}

export interface DbSupplyRow {
  id: string;
  name: string;
  unit: string;
  current_stock: number;
  minimum_stock: number;
  cost: number;
  supplier?: string | null;
  status?: string;
  last_restocked?: string | null;
  created_at?: string;
  updated_at?: string;
}
